import { useEffect, useState } from 'react';
import { Save, Copy, Eye, X } from 'lucide-react';
import MacroSection from '../components/ui/MacroSection';
import CameraShootsSection from '../components/camera/CameraShootsSection';
import Toggle from '../components/ui/Toggle';
import useImageStore from '../stores/media/imageStore';
import useGifStore from '../stores/media/gifStore';
import useWebcamStore from '../stores/media/webcamStore';
import useExportStore, { sameSignature } from '../stores/ui/exportStore';
import { getExportBaseName } from '../utils/importUtils';
import useExportUpscale from '../hooks/useExportUpscale';
import * as exportService from '../services/exportService';
import SliderBundle from '../components/ui/SliderBundle';
import Button from '../components/ui/Button';
import ControlSection, { ControlGroup, ControlLabel, ControlRow } from '../components/ui/ControlSection';
import TextInput from '../components/ui/TextInput';
import styles from './ExportPage.module.css';

function getDefaultExportName(sourceName = '') {
  const base = getExportBaseName(sourceName);
  return base.endsWith('_DITHERED') ? base : `${base}_DITHERED`;
}

export default function ExportPage() {
  const sourceName = useImageStore((s) => s.sourceName);
  const lastRenderJobId = useImageStore((s) => s.lastRenderJobId);
  const gifFrames = useGifStore((s) => s.frames);
  const renderGeneration = useGifStore((s) => s.renderGeneration);
  const shoots = useWebcamStore((s) => s.shoots) || [];
  const deleteShoot = useWebcamStore((s) => s.deleteShoot);
  const clearShoots = useWebcamStore((s) => s.clearShoots);
  const previewUrl = useExportStore((s) => s.previewUrl);
  const previewSignature = useExportStore((s) => s.previewSignature);
  const previewWidth = useExportStore((s) => s.previewWidth);
  const previewHeight = useExportStore((s) => s.previewHeight);
  const status = useExportStore((s) => s.status);
  const busy = useExportStore((s) => s.busy); // null | 'generate' | 'save' | 'copy'

  const [exportName, setExportName] = useState(getDefaultExportName(sourceName));
  const livePreview = useExportStore((s) => s.livePreview);
  const setLivePreview = useExportStore((s) => s.setLivePreview);
  const {
    value: effectiveUpscale,
    max: maxUpscale,
    onChange: handleUpscaleChange,
    isLivePreviewActive,
    isGifSource,
    hasOutput,
  } = useExportUpscale();

  const exportFormat = isGifSource ? 'GIF' : 'PNG';
  const exportBaseName = getExportBaseName(exportName.trim() || getDefaultExportName(sourceName));

  // What the output looks like right now; a preview is valid only for the same signature.
  const currentSignature = exportService.buildExportSignature({
    isGifSource,
    upscale: effectiveUpscale,
    renderJobId: lastRenderJobId,
    generation: renderGeneration,
    frames: gifFrames,
  });
  const isPreviewValid = Boolean(previewUrl) && sameSignature(previewSignature, currentSignature);

  // Leaving the page cancels a GIF export in progress and hides the status line.
  useEffect(() => () => exportService.releasePage(), []);

  useEffect(() => {
    setExportName(getDefaultExportName(sourceName));
  }, [sourceName]);

  const handleToggleLivePreview = (val) => {
    setLivePreview(val === 'on' || val === true);
  };

  // Live preview (stills only): refresh the PNG after each render, when the page is idle.
  useEffect(() => {
    if (!isLivePreviewActive || !hasOutput) return undefined;
    return exportService.scheduleLivePreview(lastRenderJobId);
  }, [isLivePreviewActive, hasOutput, lastRenderJobId]);

  const exportOptions = { isGifSource, upscale: effectiveUpscale };
  const handleGeneratePreview = () => exportService.generatePreview(exportOptions);
  const handleCancel = () => exportService.cancelGeneration();
  const handleCopy = () => exportService.copy(exportOptions);
  const handleSave = () => exportService.save({ ...exportOptions, baseName: exportBaseName });
  const handleSaveShoot = (shoot) => exportService.saveShoot(shoot, { upscale: effectiveUpscale });
  const handleCopyShoot = (shoot) => exportService.copyShoot(shoot, { upscale: effectiveUpscale });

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
