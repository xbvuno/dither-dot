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
import useWebcamStore, { WEBCAM_SOURCE } from '../../stores/media/webcamStore';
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
  const viewerLoading = useImageStore((s) => s.viewerLoading);
  const setViewerLoading = useImageStore((s) => s.setViewerLoading);
  const setSourceFromBlob = useImageStore((s) => s.setSourceFromBlob);
  const setSourceDirect = useImageStore((s) => s.setSourceDirect);

  const history = useGalleryStore((s) => s.history);
  const randomImages = useGalleryStore((s) => s.randomImages);
  const addRandomImage = useGalleryStore((s) => s.addRandomImage);
  const pushHistory = useGalleryStore((s) => s.pushHistory);
  const pushGifHistory = useGalleryStore((s) => s.pushGifHistory);
  const removeHistoryItem = useGalleryStore((s) => s.removeHistoryItem);
  const clearHistory = useGalleryStore((s) => s.clearHistory);

  const frames = useGifStore((s) => s.frames);
  const currentFrameIndex = useGifStore((s) => s.currentFrameIndex);
  const playing = useGifStore((s) => s.playing);
  const frameStates = useGifStore((s) => s.frameStates);
  const setCurrentFrameIndex = useGifStore((s) => s.setCurrentFrameIndex);
  const setPlaying = useGifStore((s) => s.setPlaying);
  const setGifFrames = useGifStore((s) => s.setFrames);
  const setDecoding = useGifStore((s) => s.setDecoding);
  const clearGifFrames = useGifStore((s) => s.clearFrames);

  const webcamActive = useWebcamStore((s) => s.active);
  const webcamStarting = useWebcamStore((s) => s.starting);
  const webcamStream = useWebcamStore((s) => s.stream);
  const webcamMirrored = useWebcamStore((s) => s.mirrored);
  const startWebcam = useWebcamStore((s) => s.startWebcam);
  const stopWebcam = useWebcamStore((s) => s.stopWebcam);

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

  // Import handlers
  const doImport = useCallback(
    async (blob, name) => {
      const isGif = blob?.type === 'image/gif' || name?.toLowerCase().endsWith('.gif');
      if (isGif) {
        setDecoding(true);
        setViewerLoading(true);
        try {
          const { decodeGifWithWorker, rgbaFrameToPngBlob, blobToDataUrl } = await import('../../utils/gifDecodeUtils');
          const decoded = await decodeGifWithWorker(blob);
          if (!decoded.frames.length) {
            throw new Error('GIF decode returned no frames.');
          }

          setGifFrames(decoded.frames, decoded.loop);
          setPlaying(true);

          const firstFrameBlob = await rgbaFrameToPngBlob(decoded.frames[0]);
          await setSourceFromBlob(firstFrameBlob, name, { skipHistory: true });

          const previewSrc = await blobToDataUrl(firstFrameBlob);
          const gifDataUrl = await blobToDataUrl(blob);
          pushGifHistory(previewSrc, name, gifDataUrl);
        } catch (error) {
          alert(error instanceof Error ? error.message : 'GIF decode failed.');
        } finally {
          setDecoding(false);
          setViewerLoading(false);
        }
        return;
      }

      clearGifFrames();

      const isWebp = blob?.type === 'image/webp' || name?.toLowerCase().endsWith('.webp');
      if (isWebp) {
        const { blobToDataUrl, getStaticPreviewFromBlob } = await import('../../utils/gifDecodeUtils');
        const animDataUrl = await blobToDataUrl(blob);
        const previewSrc = await getStaticPreviewFromBlob(blob);
        await setSourceFromBlob(blob, name, { skipHistory: true });
        pushGifHistory(previewSrc, name, animDataUrl);
        return;
      }

      await setSourceFromBlob(blob, name);
    },
    [clearGifFrames, pushGifHistory, setDecoding, setGifFrames, setPlaying, setSourceFromBlob, setViewerLoading]
  );

  const confirmVideoImport = useCallback(
    async (frames, name, options = {}) => {
      setPendingVideo(null);
      setViewerLoading(true);
      setDecoding(true);
      try {
        const { rgbaFrameToPngBlob, blobToDataUrl } = await import('../../utils/gifDecodeUtils');
        setGifFrames(frames, 0, options);
        setPlaying(true);

        const firstFrameBlob = await rgbaFrameToPngBlob(frames[0]);
        await setSourceFromBlob(firstFrameBlob, name, { skipHistory: true });

        const previewSrc = await blobToDataUrl(firstFrameBlob);
        pushHistory(previewSrc, name);
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Failed to finalize video import.');
      } finally {
        setViewerLoading(false);
        setDecoding(false);
      }
    },
    [pushHistory, setDecoding, setGifFrames, setPlaying, setSourceFromBlob, setViewerLoading]
  );

  const importMultiImages = useCallback(
    async (files) => {
      setViewerLoading(true);
      setDecoding(true);
      try {
        const { loadImagesAsFrames } = await import('../../utils/videoDecodeUtils');
        const { rgbaFrameToPngBlob, blobToDataUrl } = await import('../../utils/gifDecodeUtils');
        const { stripExtension } = await import('../../utils/importUtils');

        const result = await loadImagesAsFrames(files);
        if (!result.frames.length) {
          throw new Error('No valid frames extracted from image files.');
        }

        const name = `${stripExtension(files[0].name).toUpperCase()} (${files.length} FRAMES)`;
        setGifFrames(result.frames, 0);
        setPlaying(true);

        const firstFrameBlob = await rgbaFrameToPngBlob(result.frames[0]);
        await setSourceFromBlob(firstFrameBlob, name, { skipHistory: true });

        const previewSrc = await blobToDataUrl(firstFrameBlob);
        pushGifHistory(previewSrc, name, previewSrc);
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Multi-image sequence import failed.');
      } finally {
        setViewerLoading(false);
        setDecoding(false);
      }
    },
    [pushGifHistory, setDecoding, setGifFrames, setPlaying, setSourceFromBlob, setViewerLoading]
  );

  const importWithSizeCheck = useCallback(
    async (blob, name) => {
      const { getImageDimensions, LARGE_IMAGE_THRESHOLD } = await import('../../utils/importUtils');
      const dimensions = await getImageDimensions(blob);
      // LARGE_IMAGE_THRESHOLD is a pixel count (e.g. 1920*1080), not a side length.
      const isOversized = dimensions.width * dimensions.height > LARGE_IMAGE_THRESHOLD;

      if (isOversized) {
        setPendingImport({ blob, name, dimensions });
        return;
      }

      await doImport(blob, name);
    },
    [doImport]
  );

  const importFromFile = useCallback(
    async (file) => {
      const { validateImageFile, stripExtension, isVideoFile } = await import('../../utils/importUtils');
      try {
        await validateImageFile(file);
        const name = stripExtension(file.name).toUpperCase();

        if (isVideoFile(file)) {
          if (typeof window.VideoDecoder === 'undefined') {
            alert('Your browser does not support VideoDecoder');
            return;
          }
          setPendingVideo({ file, name });
          return;
        }

        await importWithSizeCheck(file, name);
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Media import failed.', 'error');
      }
    },
    [importWithSizeCheck]
  );

  const handleFilePickerChange = async (event) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    if (files.length > 1) {
      await importMultiImages(files);
    } else {
      await importFromFile(files[0]);
    }
    event.target.value = '';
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
          await importFromFile(blob);
          return;
        }
      }

      const files = Array.from(clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
      if (files.length > 1) {
        event.preventDefault();
        await importMultiImages(files);
      } else if (files.length === 1) {
        event.preventDefault();
        await importFromFile(files[0]);
      }
    },
    [importFromFile, importMultiImages]
  );

  useEffect(() => {
    const onGlobalPaste = (event) => {
      const target = event.target;
      const isInput = target instanceof HTMLInputElement && target.type === 'text';
      const isTextarea = target instanceof HTMLTextAreaElement;
      if (isInput || isTextarea) return;

      handlePaste(event);
    };

    window.addEventListener('paste', onGlobalPaste);
    return () => window.removeEventListener('paste', onGlobalPaste);
  }, [handlePaste]);

  const importFromClipboardButton = async () => {
    if (!navigator.clipboard?.read) {
      notify('Clipboard read API is not available in this browser. Try Ctrl+V instead.', 'warning');
      return;
    }

    try {
      const items = await navigator.clipboard.read();
      const imageItem = items.find((item) => item.types.some((type) => type.startsWith('image/')));

      if (!imageItem) {
        notify('No image found in clipboard.', 'warning');
        return;
      }

      const imageType = imageItem.types.find((type) => type.startsWith('image/'));
      if (!imageType) return;

      const blob = await imageItem.getType(imageType);
      const { validateImageFile, buildClipboardFileName } = await import('../../utils/importUtils');
      await validateImageFile(blob);
      await importWithSizeCheck(blob, buildClipboardFileName(imageType));
    } catch {
      notify('Failed to read image from clipboard.', 'error');
    }
  };

  const handleDrop = async (event) => {
    event.preventDefault();
    setIsDropActive(false);

    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) return;

    if (files.length > 1) {
      await importMultiImages(files);
    } else {
      await importFromFile(files[0]);
    }
  };

  const handleWebcamToggle = async () => {
    if (webcamActive) {
      stopWebcam();
      useImageStore.getState().resetToDefault();
      return;
    }

    await startWebcam();
    const state = useWebcamStore.getState();
    if (!state.active) return;
    clearGifFrames();
    setSourceDirect(WEBCAM_SOURCE, 'CAMERA', 'webcam');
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
      await handleSelectPreset(newItem);
    } catch (error) {
      console.error('Random image fetch failed:', error);
    } finally {
      setIsRandomLoading(false);
    }
  };

  const handleSelectPreset = async (preset) => {
    const isGifPreset = Boolean(preset.isGif || preset.src?.endsWith?.('.gif') || preset.name?.toLowerCase().includes('cow'));
    if (isGifPreset) {
      setDecoding(true);
      setViewerLoading(true);
      try {
        const response = await fetch(preset.src);
        if (!response.ok) throw new Error('Failed to load preset GIF');
        const blob = await response.blob();
        const { decodeGifWithWorker, rgbaFrameToPngBlob } = await import('../../utils/gifDecodeUtils');
        const decoded = await decodeGifWithWorker(blob);
        if (!decoded.frames.length) throw new Error('No frames in preset GIF');

        setGifFrames(decoded.frames, decoded.loop);
        setPlaying(true);

        const firstFrameBlob = await rgbaFrameToPngBlob(decoded.frames[0]);
        await setSourceFromBlob(firstFrameBlob, preset.name, { skipHistory: true });
      } catch (err) {
        console.error('Failed to load preset GIF:', err);
      } finally {
        setDecoding(false);
        setViewerLoading(false);
      }
      return;
    }

    clearGifFrames();
    setSourceDirect(preset.src, preset.name, 'preset');
  };

  const handleSelectHistory = async (item) => {
    if (item.kind === 'gif') {
      if (item.gifDataUrl) {
        setDecoding(true);
        setViewerLoading(true);
        try {
          const response = await fetch(item.gifDataUrl);
          const blob = await response.blob();
          const { decodeGifWithWorker, rgbaFrameToPngBlob } = await import('../../utils/gifDecodeUtils');
          const decoded = await decodeGifWithWorker(blob);
          if (decoded.frames.length) {
            setGifFrames(decoded.frames, decoded.loop);
            setPlaying(true);
            const firstFrameBlob = await rgbaFrameToPngBlob(decoded.frames[0]);
            await setSourceFromBlob(firstFrameBlob, item.name, { skipHistory: true });
          }
        } catch (err) {
          console.error('Failed to re-decode history GIF:', err);
        } finally {
          setDecoding(false);
          setViewerLoading(false);
        }
        return;
      }
      setSourceDirect(item.src, item.name, 'imported');
      return;
    }

    clearGifFrames();
    setSourceDirect(item.src, item.name, 'imported');
  };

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
            await doImport(blob, name);
          }}
          onCancel={() => setPendingImport(null)}
        />
      )}

      {pendingVideo && (
        <VideoImportDialog
          file={pendingVideo.file}
          name={pendingVideo.name}
          onConfirm={confirmVideoImport}
          onCancel={() => setPendingVideo(null)}
        />
      )}
    </>
  );
}
