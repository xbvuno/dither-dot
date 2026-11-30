import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Save, Copy, Eye, X } from 'lucide-react';
import MacroSection from '../components/ui/MacroSection';
import CameraShootsSection from '../components/camera/CameraShootsSection';
import Toggle from '../components/ui/Toggle';
import useImageStore from '../stores/media/imageStore';
import useGifStore from '../stores/media/gifStore';
import useWebcamStore from '../stores/media/webcamStore';
import useExportStore, { sameSignature } from '../stores/ui/exportStore';
import { getExportBaseName } from '../utils/importUtils';
import { getOutputCanvas, getOutputSize, subscribeOutputSize } from '../utils/canvasRegistry';
import {
  exportCurrentGif,
  createUpscaledCanvas,
  canvasToBlob,
  downloadBlob,
  getMaxUpscale,
  isAbortError,
  normalizeUpscale,
} from '../utils/exportGif';
import SliderBundle from '../components/ui/SliderBundle';
import Button from '../components/ui/Button';
import ControlSection, { ControlGroup, ControlLabel, ControlRow } from '../components/ui/ControlSection';
import TextInput from '../components/ui/TextInput';
import styles from './ExportPage.module.css';

const LIVE_PREVIEW_STORAGE_KEY = 'dither-dot:export-live-preview';

function getStoredLivePreview() {
  try {
    const val = localStorage.getItem(LIVE_PREVIEW_STORAGE_KEY);
    return val !== null ? val === 'true' : true;
  } catch {
    return true;
  }
}

function storeLivePreview(value) {
  try {
    localStorage.setItem(LIVE_PREVIEW_STORAGE_KEY, String(value));
  } catch {
    // Storage unavailable: the toggle still works for this session.
  }
}

function getDefaultExportName(sourceName = '') {
  const base = getExportBaseName(sourceName);
  return base.endsWith('_DITHERED') ? base : `${base}_DITHERED`;
}

async function copyBlobToClipboard(blob) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('Clipboard write API is not available in this browser.');
  }
  await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
}

function getExportCanvasOrThrow() {
  const canvas = getOutputCanvas();
  if (!canvas) {
    throw new Error('No output to export yet. Process an image first.');
  }
  return canvas;
}

/** PNG of the current output at the given upscale. */
async function renderStillBlob(upscale) {
  return canvasToBlob(createUpscaledCanvas(getExportCanvasOrThrow(), upscale));
}

function errorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default function ExportPage() {
  const sourceName = useImageStore((s) => s.sourceName);
  const lastRenderJobId = useImageStore((s) => s.lastRenderJobId);
  const upscale = useImageStore((s) => s.exportUpscale);
  const setUpscale = useImageStore((s) => s.setExportUpscale);
  const gifFrames = useGifStore((s) => s.frames);
  const renderGeneration = useGifStore((s) => s.renderGeneration);
  const shoots = useWebcamStore((s) => s.shoots) || [];
  const deleteShoot = useWebcamStore((s) => s.deleteShoot);
  const clearShoots = useWebcamStore((s) => s.clearShoots);
  const previewUrl = useExportStore((s) => s.previewUrl);
  const previewBlob = useExportStore((s) => s.previewBlob);
  const previewSignature = useExportStore((s) => s.previewSignature);
  const previewWidth = useExportStore((s) => s.previewWidth);
  const previewHeight = useExportStore((s) => s.previewHeight);
  const setPreview = useExportStore((s) => s.setPreview);

  const [exportName, setExportName] = useState(getDefaultExportName(sourceName));
  const [livePreview, setLivePreview] = useState(getStoredLivePreview);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(null); // null | 'generate' | 'save' | 'copy'

  const statusTimerRef = useRef(null);
  const abortRef = useRef(null);

  const isGifSource = gifFrames.length > 1;
  const isLivePreviewActive = livePreview && !isGifSource;
  const exportFormat = isGifSource ? 'GIF' : 'PNG';
  const exportBaseName = getExportBaseName(exportName.trim() || getDefaultExportName(sourceName));

  // Reactive: the page re-renders when the output appears or changes size.
  const { width: baseWidth, height: baseHeight } = useSyncExternalStore(subscribeOutputSize, getOutputSize);
  const maxUpscale = getMaxUpscale(baseWidth, baseHeight, isGifSource ? gifFrames.length : 1);
  const effectiveUpscale = isLivePreviewActive ? 1 : Math.min(normalizeUpscale(upscale), maxUpscale);

  // What the output looks like right now; a preview is valid only for the same signature.
  const currentSignature = isGifSource
    ? { kind: 'gif', generation: renderGeneration, frames: gifFrames, upscale: effectiveUpscale }
    : { kind: 'still', renderJobId: lastRenderJobId, upscale: effectiveUpscale };
  const isPreviewValid = Boolean(previewUrl) && sameSignature(previewSignature, currentSignature);
  const hasOutput = baseWidth > 0 && baseHeight > 0;

  /** Shows a status line; messages with a duration clear themselves. */
  const showStatus = useCallback((message, durationMs = 0) => {
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = null;
    setStatus(message);
    if (message && durationMs > 0) {
      statusTimerRef.current = setTimeout(() => {
        statusTimerRef.current = null;
        setStatus(null);
      }, durationMs);
    }
  }, []);

  useEffect(() => () => {
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    // Leaving the page cancels a GIF export in progress.
    abortRef.current?.abort();
  }, []);

  useEffect(() => {
    setExportName(getDefaultExportName(sourceName));
  }, [sourceName]);

  // Keep the stored upscale inside what this output allows.
  useEffect(() => {
    if (!isLivePreviewActive && hasOutput && upscale > maxUpscale) setUpscale(maxUpscale);
  }, [isLivePreviewActive, hasOutput, upscale, maxUpscale, setUpscale]);

  const handleToggleLivePreview = (val) => {
    const isLive = val === 'on' || val === true;
    setLivePreview(isLive);
    storeLivePreview(isLive);
  };

  const handleUpscaleChange = (newUpscale) => {
    setUpscale(Math.min(normalizeUpscale(newUpscale), maxUpscale));
  };

  // Live preview (stills only): refresh the PNG after each render, when the page is idle.
  useEffect(() => {
    if (!isLivePreviewActive || !hasOutput) return undefined;

    let canceled = false;
    let idleHandle = null;
    const signature = { kind: 'still', renderJobId: lastRenderJobId, upscale: 1 };

    const generate = async () => {
      try {
        const outputCanvas = getOutputCanvas();
        if (!outputCanvas || canceled) return;
        const blob = await canvasToBlob(outputCanvas);
        if (!canceled) {
          setPreview(blob, signature, { width: outputCanvas.width, height: outputCanvas.height });
        }
      } catch {
        // A render replaced the canvas meanwhile; the next run will catch up.
      }
    };

    const timer = setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idleHandle = window.requestIdleCallback(() => { void generate(); }, { timeout: 1000 });
      } else {
        void generate();
      }
    }, 250);

    return () => {
      canceled = true;
      clearTimeout(timer);
      if (idleHandle !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
    };
  }, [isLivePreviewActive, hasOutput, lastRenderJobId, setPreview]);

  const handleGeneratePreview = async () => {
    const signature = currentSignature;

    if (!isGifSource) {
      setBusy('generate');
      try {
        const outputCanvas = getExportCanvasOrThrow();
        const blob = await renderStillBlob(effectiveUpscale);
        setPreview(blob, signature, {
          width: outputCanvas.width * effectiveUpscale,
          height: outputCanvas.height * effectiveUpscale,
        });
        showStatus(null);
      } catch (error) {
        showStatus(errorMessage(error, 'Preview generation failed.'), 4000);
      } finally {
        setBusy(null);
      }
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setBusy('generate');
    showStatus('RENDERING FRAMES: 0%');
    try {
      const result = await exportCurrentGif({
        upscale: effectiveUpscale,
        signal: controller.signal,
        onProgress: ({ phase, done, total }) => {
          if (controller.signal.aborted) return;
          if (phase === 'encode') showStatus('ENCODING GIF...');
          else showStatus(`RENDERING FRAMES: ${Math.round((done / total) * 100)}%`);
        },
      });
      // The export restarts by itself when settings change mid-way, so the blob
      // belongs to the generation it reports, not necessarily the one it started on.
      setPreview(result.blob, { ...signature, generation: result.generation }, {
        width: result.width,
        height: result.height,
      });
      showStatus(null);
    } catch (error) {
      if (isAbortError(error)) showStatus('EXPORT CANCELLED.', 2500);
      else showStatus(errorMessage(error, 'GIF preview generation failed.'), 5000);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(null);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleCopy = async () => {
    setBusy('copy');
    try {
      showStatus('COPYING TO CLIPBOARD...');
      // Clipboards take PNG only: for GIFs this copies the current frame.
      const blob = !isGifSource && isPreviewValid && previewBlob
        ? previewBlob
        : await renderStillBlob(effectiveUpscale);
      await copyBlobToClipboard(blob);
      showStatus(isGifSource ? 'CURRENT FRAME COPIED TO CLIPBOARD.' : 'COPIED TO CLIPBOARD!', 2500);
    } catch (error) {
      showStatus(errorMessage(error, 'Copy failed.'), 4000);
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    setBusy('save');
    try {
      if (isGifSource) {
        if (!isPreviewValid || !previewBlob) throw new Error('Generate the GIF before saving.');
        downloadBlob(previewBlob, `${exportBaseName}.gif`);
        showStatus('GIF EXPORTED.', 2500);
      } else {
        showStatus('SAVING...');
        const blob = isPreviewValid && previewBlob ? previewBlob : await renderStillBlob(effectiveUpscale);
        downloadBlob(blob, `${exportBaseName}.png`);
        showStatus('PNG EXPORTED.', 2500);
      }
    } catch (error) {
      showStatus(errorMessage(error, 'Save failed.'), 4000);
    } finally {
      setBusy(null);
    }
  };

  const shootBlob = async (shoot) => {
    if (shoot.canvas) return canvasToBlob(createUpscaledCanvas(shoot.canvas, effectiveUpscale));
    const response = await fetch(shoot.dataUrl);
    return response.blob();
  };

  const handleSaveShoot = async (shoot) => {
    try {
      downloadBlob(await shootBlob(shoot), `${shoot.name}.png`);
      showStatus('PHOTO SAVED.', 2500);
    } catch (error) {
      showStatus(errorMessage(error, 'Save photo failed.'), 4000);
    }
  };

  const handleCopyShoot = async (shoot) => {
    try {
      await copyBlobToClipboard(await shootBlob(shoot));
      showStatus('PHOTO COPIED TO CLIPBOARD.', 2500);
    } catch (error) {
      showStatus(errorMessage(error, 'Copy photo failed.'), 4000);
    }
  };

  const isBusy = busy !== null;
  const generatingGif = busy === 'generate' && isGifSource;
  const canSave = isGifSource ? isPreviewValid : hasOutput;

  return (
    <div>
      <MacroSection title="EXPORT">
        <ControlSection>
          <label htmlFor='export-name-input' style={{ display: 'block' }}>
            <ControlLabel>EXPORT NAME</ControlLabel>
          </label>
          <TextInput
            name='exportName'
            id='export-name-input'
            value={exportName}
            onChange={(event) => setExportName(event.target.value)}
            disabled={isBusy}
            aria-label='Export Name'
            suffix={`.${exportFormat.toLowerCase()}`}
          />
        </ControlSection>

        {!isGifSource && (
          <ControlSection>
            <ControlRow>
              <ControlLabel>LIVE PREVIEW</ControlLabel>
              <Toggle
                value={livePreview}
                onChange={handleToggleLivePreview}
                ariaLabel="Live preview"
              />
            </ControlRow>
          </ControlSection>
        )}

        <ControlSection>
          <SliderBundle
            label='UPSCALE'
            min={1}
            max={Math.max(1, maxUpscale)}
            step={1}
            defaultValue={1}
            value={effectiveUpscale}
            onChange={handleUpscaleChange}
            disabled={isLivePreviewActive || isBusy}
            pinId="export:upscale"
          />
        </ControlSection>

        <ControlSection>
          <ControlGroup>
            {generatingGif ? (
              <Button className={styles['export-btn']} onClick={handleCancel}>
                <X size={13} strokeWidth={1.5} />
                CANCEL
              </Button>
            ) : (
              <Button
                className={styles['export-btn']}
                onClick={handleGeneratePreview}
                disabled={isLivePreviewActive || isBusy || !hasOutput}
                title={isLivePreviewActive ? 'Disabled while Live Preview is active' : 'Generate preview'}
              >
                <Eye size={13} strokeWidth={1.5} />
                {busy === 'generate' ? 'GENERATING...' : 'GENERATE'}
              </Button>
            )}
            <Button
              className={styles['export-btn']}
              onClick={handleSave}
              disabled={isBusy || !canSave}
            >
              <Save size={13} strokeWidth={1.5} />
              {busy === 'save' ? 'SAVING...' : isGifSource ? 'SAVE GIF' : 'SAVE PNG'}
            </Button>
            <Button
              className={styles['export-btn']}
              onClick={handleCopy}
              disabled={isBusy || !hasOutput}
              title={isGifSource ? 'Copies the current frame as PNG' : 'Copy PNG'}
            >
              <Copy size={13} strokeWidth={1.5} />
              COPY
            </Button>
          </ControlGroup>
          {status && <p className={styles.status} role='status'>{status}</p>}
        </ControlSection>

        {isGifSource && !isPreviewValid && !generatingGif && (
          <ControlSection>
            <p className='export-gif-warning-text' style={{ color: '#ffffff', fontSize: 'var(--text-xs)', letterSpacing: '0.03em', margin: 0 }}>
              GENERATE THE GIF BEFORE SAVING
            </p>
          </ControlSection>
        )}

        {shoots.length > 0 ? (
          <CameraShootsSection
            shoots={shoots}
            onClearShoots={clearShoots}
            onDeleteShoot={deleteShoot}
            onSaveShoot={handleSaveShoot}
            onCopyShoot={handleCopyShoot}
          />
        ) : (
          previewUrl && previewSignature?.kind === currentSignature.kind && (
            <ControlSection label={`PREVIEW (${previewWidth} x ${previewHeight})`}>
              <img
                src={previewUrl}
                className={styles.preview}
                alt='preview'
              />
              <p className={styles['preview-hint']}>DRAG AND DROP IT EVERYWHERE</p>
            </ControlSection>
          )
        )}
      </MacroSection>
    </div>
  );
}
