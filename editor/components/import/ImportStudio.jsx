import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  FileUp,
  Clipboard,
  Copy,
  Camera,
  CameraOff,
  Dices,
  Trash2,
  Film,
} from 'lucide-react';
import useImageStore from '../../stores/media/imageStore';
import useGalleryStore, { GALLERY_PRESETS } from '../../stores/data/galleryStore';
import useGifStore from '../../stores/media/gifStore';
import useWebcamStore from '../../stores/media/webcamStore';
import { TASK, useHasTask } from '../../stores/ui/taskStore';
import * as mediaService from '../../services/mediaService';
import useTemplateStore, { buildCurrentTemplate } from '../../stores/data/templateStore';
import { TEMPLATES } from '../../constants/templates';
import { notify } from '../../stores/ui/popupStore';
import ZoomableDiv from '../canvas/ZoomableDiv';
import ImageShader from '../canvas/ImageShader';
import Spinner from '../ui/Spinner';
import PopupMessage from '../layout/PopupMessage';
import WebcamSection from './WebcamSection';
import LargeImageDialog from './LargeImageDialog';
import VideoImportDialog from './VideoImportDialog';
import { INPUT_ACCEPT } from '../../utils/importUtils';
import TemplateContextMenu from '../template/TemplateContextMenu';
import TemplateCard from '../template/TemplateCard';
import OriginalMediaPreview from '../canvas/OriginalMediaPreview';
import Button from '../ui/Button';
import ControlSection, { ControlLabel } from '../ui/ControlSection';
import styles from './ImportStudio.module.css';
import zoomableStyles from '../canvas/ZoomableDiv.module.css';

export default function ImportStudio() {
  const inputRef = useRef(null);

  const [isDropActive, setIsDropActive] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);
  const [pendingVideo, setPendingVideo] = useState(null);
  const [isRandomLoading, setIsRandomLoading] = useState(false);

  const sourceImg = useImageStore((s) => s.sourceImg);
  const sourceName = useImageStore((s) => s.sourceName);
  const viewerLoading = useHasTask(TASK.SOURCE_LOAD, TASK.IMPORT);

  const history = useGalleryStore((s) => s.history);
  const randomImages = useGalleryStore((s) => s.randomImages);
  const addRandomImage = useGalleryStore((s) => s.addRandomImage);
  const removeHistoryItem = useGalleryStore((s) => s.removeHistoryItem);
  const clearHistory = useGalleryStore((s) => s.clearHistory);

  const frames = useGifStore((s) => s.frames);
  const currentFrameIndex = useGifStore((s) => s.currentFrameIndex);
  const playing = useGifStore((s) => s.playing);
  const frameStates = useGifStore((s) => s.frameStates);
  const setCurrentFrameIndex = useGifStore((s) => s.setCurrentFrameIndex);
  const setPlaying = useGifStore((s) => s.setPlaying);

  const webcamActive = useWebcamStore((s) => s.active);
  const webcamStarting = useWebcamStore((s) => s.starting);
  const webcamStream = useWebcamStore((s) => s.stream);
  const webcamMirrored = useWebcamStore((s) => s.mirrored);

  const selectedTemplateId = useTemplateStore((s) => s.selectedTemplateId);
  const applyTemplate = useTemplateStore((s) => s.applyTemplate);
  const currentTemplate = useTemplateStore((s) => s.currentTemplate);
  const snapshotCurrentTemplate = useTemplateStore((s) => s.snapshotCurrentTemplate);

  useEffect(() => {
    if (!currentTemplate) {
      snapshotCurrentTemplate();
    }
  }, [currentTemplate, snapshotCurrentTemplate]);

  const activeCurrentTemplate = useMemo(() => {
    return currentTemplate || buildCurrentTemplate();
  }, [currentTemplate]);

  const templatesList = useMemo(() => {
    return [activeCurrentTemplate, ...TEMPLATES];
  }, [activeCurrentTemplate]);

  const [contextMenu, setContextMenu] = useState(null);

  const handleOpenContextMenu = useCallback((e, tpl) => {
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      tpl,
    });
  }, []);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);


  const mediaColRef = useRef(null);
  const resizeHandleRef = useRef(null);

  // Remember if editor was playing or paused before entering ImportStudio
  const wasPlayingBeforeImportRef = useRef(useGifStore.getState().playing);

  // Auto-play GIF in Import view, then restore previous editor playback state on unmount
  useEffect(() => {
    const wasPlaying = wasPlayingBeforeImportRef.current;
    if (frames.length > 1 && !useGifStore.getState().playing) {
      setPlaying(true);
    }

    return () => {
      setPlaying(wasPlaying);
    };
  }, [frames.length, setPlaying]);

  const isCurrentFrameDone = frameStates[currentFrameIndex] === 'done';

  // GIF playback animation loop in Import view
  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    if (!isCurrentFrameDone) return;

    const nextIndex = (currentFrameIndex + 1) % frames.length;
    if (!frames[nextIndex]) {
      setPlaying(false);
      return;
    }

    const activeFrameDelay = frames[currentFrameIndex]?.delay;
    const delay = Math.max(20, Number(activeFrameDelay) || 100);

    const timer = window.setTimeout(() => {
      setCurrentFrameIndex(nextIndex);
    }, delay);

    return () => window.clearTimeout(timer);
  }, [currentFrameIndex, isCurrentFrameDone, frames, playing, setCurrentFrameIndex, setPlaying]);

  // Resize column 1 handler
  useEffect(() => {
    const col = mediaColRef.current;
    const handle = resizeHandleRef.current;
    if (!col || !handle) return;

    const root = document.documentElement;
    const minW = 320;
    const maxW = 768;

    try {
      const savedWidth = window.localStorage.getItem('dither-dot:import-media-width');
      if (savedWidth) {
        const parsed = parseFloat(savedWidth);
        if (!isNaN(parsed) && parsed >= minW && parsed <= maxW) {
          col.style.width = `${parsed}px`;
        }
      }
    } catch {
      // ignore
    }

    let isResizing = false;
    let startX = 0;
    let startWidth = 0;
    let pendingWidth = null;
    let frameId = null;

    const clampWidth = (val) => Math.max(minW, Math.min(maxW, val));

    const flushWidth = () => {
      frameId = null;
      if (pendingWidth == null) return;
      col.style.width = pendingWidth + 'px';
      pendingWidth = null;
    };

    const startResize = (e) => {
      e.preventDefault();
      isResizing = true;
      startX = e.clientX;
      startWidth = col.getBoundingClientRect().width;
      handle.classList.add(styles.dragging);
      root?.classList.add('is-resizing-aside');
    };

    const stopResize = () => {
      if (!isResizing) return;
      isResizing = false;
      handle.classList.remove(styles.dragging);
      root?.classList.remove('is-resizing-aside');

      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }

      if (pendingWidth != null) {
        col.style.width = pendingWidth + 'px';
        pendingWidth = null;
      }

      try {
        const currentWidth = col.getBoundingClientRect().width;
        window.localStorage.setItem('dither-dot:import-media-width', String(clampWidth(currentWidth)));
      } catch {
        // ignore
      }
    };

    const onMouseMove = (e) => {
      if (!isResizing) return;
      const deltaX = e.clientX - startX;
      let newWidth = clampWidth(startWidth + deltaX);
      pendingWidth = newWidth;

      if (frameId === null) {
        frameId = window.requestAnimationFrame(flushWidth);
      }
    };

    handle.addEventListener('mousedown', startResize);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', stopResize);

    return () => {
      handle.removeEventListener('mousedown', startResize);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', stopResize);
      stopResize();
      root?.classList.remove('is-resizing-aside');
    };
  }, []);

  // Import handlers: all source changes go through mediaService, which owns
  // loading state, staleness and error reporting. This component only shows
  // the dialogs the service asks for.
  const handleImportResult = useCallback((result) => {
    if (result?.status === 'needs-size-confirmation') {
      setPendingImport({ blob: result.blob, name: result.name, dimensions: result.dimensions });
    } else if (result?.status === 'needs-video-dialog') {
      setPendingVideo({ file: result.file, name: result.name });
    }
  }, []);

  const importFiles = useCallback(
    async (files) => handleImportResult(await mediaService.importFiles(files)),
    [handleImportResult]
  );

  const handleFilePickerChange = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length) await importFiles(files);
  };

  const handlePaste = useCallback(
    async (event) => {
      const clipboardData = event.clipboardData;
      if (!clipboardData) return;

      const item = Array.from(clipboardData.items || []).find((entry) => entry.type.startsWith('image/'));
      if (item) {
        event.preventDefault();
        const blob = item.getAsFile();
        if (blob) {
          await importFiles([blob]);
          return;
        }
      }

      const files = Array.from(clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
      if (files.length > 0) {
        event.preventDefault();
        await importFiles(files);
      }
    },
    [importFiles]
  );

  useEffect(() => {
    const onGlobalPaste = (event) => {
      // Dialogs own the keyboard while they are open.
      if (pendingImport || pendingVideo) return;
      const target = event.target;
      const isInput = target instanceof HTMLInputElement && target.type === 'text';
      const isTextarea = target instanceof HTMLTextAreaElement;
      if (isInput || isTextarea) return;

      handlePaste(event);
    };

    window.addEventListener('paste', onGlobalPaste);
    return () => window.removeEventListener('paste', onGlobalPaste);
  }, [handlePaste, pendingImport, pendingVideo]);

  const importFromClipboardButton = async () => {
    if (!navigator.clipboard?.read) {
      notify('Clipboard read API is not available in this browser. Try Ctrl+V instead.', 'warning');
      return;
    }

    let blob;
    let fileName;
    try {
      const items = await navigator.clipboard.read();
      const imageItem = items.find((item) => item.types.some((type) => type.startsWith('image/')));
      const imageType = imageItem?.types.find((type) => type.startsWith('image/'));
      if (!imageType) {
        notify('No image found in clipboard.', 'warning');
        return;
      }
      blob = await imageItem.getType(imageType);
      const { buildClipboardFileName } = await import('../../utils/importUtils');
      fileName = buildClipboardFileName(imageType);
    } catch {
      notify('Failed to read image from clipboard.', 'error');
      return;
    }
    await importFiles([new File([blob], fileName, { type: blob.type })]);
  };

  const handleDrop = async (event) => {
    event.preventDefault();
    setIsDropActive(false);
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length) await importFiles(files);
  };

  const handleWebcamToggle = async () => {
    if (webcamActive) {
      mediaService.stopCamera();
      return;
    }
    await mediaService.startCamera();
  };

  const handleRandomImage = async () => {
    if (isRandomLoading) return;
    setIsRandomLoading(true);
    try {
      const seed = `rnd-${Date.now()}`;
      const newItem = {
        id: `random-${seed}`,
        name: `RANDOM ${randomImages.length + 1}`,
        src: `https://picsum.photos/seed/${seed}/800/600`,
        thumb: `https://picsum.photos/seed/${seed}/200/200`,
        isRandom: true,
      };
      addRandomImage(newItem);
      await mediaService.selectPreset(newItem);
    } finally {
      setIsRandomLoading(false);
    }
  };

  const handleSelectPreset = (preset) => mediaService.selectPreset(preset);

  const handleSelectHistory = (item) => mediaService.selectHistoryItem(item);

  const handleSelectTemplate = (tplId) => {
    applyTemplate(tplId);
  };

  const hasValidMedia = Boolean(sourceImg || webcamActive);

  return (
    <>
      <div className={styles['layout-3col']}>
        {/* COLUMN 1: SELECT MEDIA (Resizable) */}
        <div
          ref={mediaColRef}
          className={`${styles.col} ${styles['col-media']}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDropActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              setIsDropActive(false);
            }
          }}
          onDrop={handleDrop}
        >
          <div className={styles['col-content']}>
            {/* Drop Zone Box */}
            <div
              className={`${styles.dropzone}${isDropActive ? ` ${styles.active}` : ''}`}
              onDragEnter={(e) => {
                e.preventDefault();
                setIsDropActive(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDropActive(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                  setIsDropActive(false);
                }
              }}
              onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
              role='button'
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
            >
              DROP IMAGE / GIF OR CTRL+V (CLICK TO BROWSE)
            </div>

            {/* Action Buttons */}
            <div className={styles['actions-grid']}>
              <Button
                className={styles['import-btn']}
                onClick={() => inputRef.current?.click()}
              >
                <FileUp size={13} strokeWidth={1.5} />
                IMPORT FILE
              </Button>
              <Button
                className={styles['import-btn']}
                onClick={importFromClipboardButton}
              >
                <Clipboard size={13} strokeWidth={1.5} />
                CLIPBOARD
              </Button>
              <Button
                className={styles['import-btn']}
                onClick={handleRandomImage}
                disabled={isRandomLoading}
              >
                <Dices size={13} strokeWidth={1.5} />
                {isRandomLoading ? 'LOADING...' : 'RANDOM'}
              </Button>
              <Button
                className={`${styles['import-btn']}${webcamActive ? ` ${styles['danger-btn']}` : ''}`}
                onClick={handleWebcamToggle}
                disabled={webcamStarting}
              >
                {webcamActive ? <CameraOff size={13} strokeWidth={1.5} /> : <Camera size={13} strokeWidth={1.5} />}
                {webcamStarting ? 'STARTING...' : webcamActive ? 'STOP CAM' : 'CAMERA MODE'}
              </Button>
            </div>

            <input
              ref={inputRef}
              type='file'
              accept={INPUT_ACCEPT}
              multiple
              style={{ display: 'none' }}
              onChange={handleFilePickerChange}
            />

            {/* Camera Controls when active */}
            {webcamActive && (
              <div style={{ marginTop: 8 }}>
                <WebcamSection />
              </div>
            )}

            {/* Gallery 1: Recent History */}
            {history.length > 0 && (
              <ControlSection>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--space-3)' }}>
                  <ControlLabel>RECENT IMPORTS</ControlLabel>
                  <button
                    type='button'
                    className={styles['clear-btn']}
                    onClick={() => {
                      clearHistory();
                    }}
                  >
                    (<span>CLEAR</span>)
                  </button>
                </div>
                <div className={styles['presets-grid']} style={{ marginTop: 4 }}>
                  {history.map((h) => {
                    const isSelected = sourceName === h.name && !webcamActive;
                    return (
                      <div
                        key={h.id}
                        className={`${styles['preset-item']} ${styles['history-item']}${isSelected ? ` ${styles.selected}` : ''}`}
                      >
                        <button
                          type='button'
                          className={styles['history-btn']}
                          onClick={() => handleSelectHistory(h)}
                        >
                          <img src={h.src} alt={h.name} className={styles['preset-thumb']} />
                          <span className={styles['preset-label']}>{h.name}</span>
                        </button>
                        {h.kind === 'gif' && (
                          <div className={styles['gif-badge']} title='Animated GIF' aria-label='Animated GIF'>
                            <Film size={14} strokeWidth={1.5} />
                          </div>
                        )}
                        <button
                          type='button'
                          className={styles['delete-btn']}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeHistoryItem(h.id);
                          }}
                          title={`Remove ${h.name}`}
                          aria-label={`Remove ${h.name}`}
                        >
                          <Trash2 size={14} strokeWidth={1.5} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </ControlSection>
            )}

            {/* Gallery 2: Random Images */}
            <ControlSection>
              <ControlLabel>
                RANDOM IMAGES (<a
                  href='https://picsum.photos/'
                  target='_blank'
                  rel='noopener noreferrer'
                  style={{ textDecoration: 'underline', color: 'inherit' }}
                >LOREM-PICSUM</a>)
              </ControlLabel>
              <div className={styles['presets-grid']} style={{ marginTop: 4 }}>
                {randomImages.map((p) => {
                  const isSelected = (sourceName === p.name || sourceImg === p.src) && !webcamActive;
                  return (
                    <button
                      key={p.id}
                      type='button'
                      className={`${styles['preset-item']}${isSelected ? ` ${styles.selected}` : ''}`}
                      onClick={() => handleSelectPreset(p)}
                    >
                      <img
                        src={p.thumb || p.src}
                        alt={p.name}
                        className={styles['preset-thumb']}
                        loading='lazy'
                        decoding='async'
                      />
                      <span className={styles['preset-label']}>{p.name}</span>
                    </button>
                  );
                })}
              </div>
            </ControlSection>

            {/* Gallery 3: Presets Library */}
            <ControlSection label="PRESETS LIBRARY">
              <div className={styles['presets-grid']} style={{ marginTop: 4 }}>
                {GALLERY_PRESETS.map((p) => {
                  const isSelected = sourceName === p.name && !webcamActive;
                  return (
                    <button
                      key={p.id}
                      type='button'
                      className={`${styles['preset-item']}${isSelected ? ` ${styles.selected}` : ''}`}
                      onClick={() => handleSelectPreset(p)}
                    >
                      <img src={p.src} alt={p.name} className={styles['preset-thumb']} />
                      {p.isGif && (
                        <div className={styles['gif-badge']} title='Animated GIF' aria-label='Animated GIF'>
                          <Film size={14} strokeWidth={1.5} />
                        </div>
                      )}
                      <span className={styles['preset-label']}>{p.name}</span>
                    </button>
                  );
                })}
              </div>
            </ControlSection>
          </div>
          <div
            ref={resizeHandleRef}
            className={`${styles['resize-handle']} resize-handle--right`}
            role='separator'
            aria-label='Resize media column'
          />
        </div>

        {/* COLUMN 2: SELECT TEMPLATE (Fixed 16rem Column to the left of Preview) */}
        <div className={`${styles.col} ${styles['col-templates']}`}>
          <div className={styles['col-content']}>
            <div className={styles['templates-list']}>
              {templatesList.map((tpl) => (
                <TemplateCard
                  key={tpl.id}
                  tpl={tpl}
                  isSelected={selectedTemplateId === tpl.id}
                  onSelect={handleSelectTemplate}
                  onContextMenu={handleOpenContextMenu}
                />
              ))}
            </div>
          </div>
        </div>
        {/* COLUMN 3: REALTIME PREVIEW & EDIT */}
        <div className={`${styles.col} ${styles['col-preview']}`}>
          <div className={styles['preview-box']}>
            {/* Top: Source / Original Media Preview */}
            {(sourceImg || webcamActive) && (
              <div className={styles['source-wrap']}>
                <span className={styles['preview-badge']}>ORIGINAL</span>
                <div className={styles['source-canvas']}>
                  <ZoomableDiv
                    content={
                      <OriginalMediaPreview
                        sourceImg={sourceImg}
                        frames={frames}
                        currentFrameIndex={currentFrameIndex}
                        isGif={frames.length > 1}
                        webcamActive={webcamActive}
                        webcamStream={webcamStream}
                        webcamMirrored={webcamMirrored}
                      />
                    }
                  />
                </div>
              </div>
            )}

            {/* Bottom: Realtime Processed / Dithered Preview */}
            <div className={styles['canvas-wrap']}>
              {(sourceImg || webcamActive) && (
                <span className={styles['preview-badge']}>DITHERED</span>
              )}
              <div className={styles['dither-canvas']}>
                <PopupMessage />
                {hasValidMedia ? (
                  <ZoomableDiv content={<ImageShader sourceImg={sourceImg} />} />
                ) : (
                  <div className={styles['empty-state']}>
                    <p>NO MEDIA LOADED</p>
                    <span>DROP AN IMAGE OR SELECT A PRESET</span>
                  </div>
                )}
                {viewerLoading && !webcamActive && (
                  <div className={zoomableStyles['loading-overlay']} role='status' aria-live='polite' aria-label='Loading preview'>
                    <Spinner />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {contextMenu && (
        <TemplateContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          tpl={contextMenu.tpl}
          onClose={handleCloseContextMenu}
          onApplyTemplate={applyTemplate}
        />
      )}

      {pendingImport && (
        <LargeImageDialog
          file={pendingImport.blob}
          name={pendingImport.name}
          dims={pendingImport.dimensions}
          onConfirm={async (blob, name) => {
            setPendingImport(null);
            await mediaService.importBlob(blob, name);
          }}
          onCancel={() => setPendingImport(null)}
        />
      )}

      {pendingVideo && (
        <VideoImportDialog
          file={pendingVideo.file}
          name={pendingVideo.name}
          onConfirm={(frames, name, options) => {
            setPendingVideo(null);
            return mediaService.importVideoFrames(frames, name, options);
          }}
          onCancel={() => setPendingVideo(null)}
        />
      )}
    </>
  );
}
