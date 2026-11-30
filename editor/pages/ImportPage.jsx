import { useCallback, useEffect, useRef, useState } from 'react';
import { FileUp, Clipboard, Camera, CameraOff, Dices } from 'lucide-react';
import MacroSection from '../components/ui/MacroSection';
import useImageStore from '../stores/media/imageStore';
import useGalleryStore from '../stores/data/galleryStore';
import useGifStore from '../stores/media/gifStore';
import useWebcamStore, { WEBCAM_SOURCE } from '../stores/media/webcamStore';
import { notify } from '../stores/ui/popupStore';

import {
  INPUT_ACCEPT,
  LARGE_IMAGE_THRESHOLD,
  stripExtension,
  isGifFile,
  isWebpFile,
  isVideoFile,
  getImageDimensions,
  buildClipboardFileName,
  validateImageFile,
} from '../utils/importUtils';
import {
  decodeGifWithWorker,
  rgbaFrameToPngBlob,
  blobToDataUrl,
  getStaticPreviewFromBlob,
} from '../utils/gifDecodeUtils';

import WebcamSection from '../components/import/WebcamSection';
import SourceSection from '../components/import/SourceSection';
import GallerySection from '../components/import/GallerySection';
import LargeImageDialog from '../components/import/LargeImageDialog';
import Button from '../components/ui/Button';
import ControlSection, { ControlGroup } from '../components/ui/ControlSection';
import CoreSettingsToggles from '../components/controls/CoreSettingsToggles';
import VideoImportDialog from '../components/import/VideoImportDialog';
import styles from './ImportPage.module.css';

export default function ImportPage() {
  const inputRef = useRef(null);
  const [isDropActive, setIsDropActive] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);
  const [pendingVideo, setPendingVideo] = useState(null);
  const [isRandomLoading, setIsRandomLoading] = useState(false);

  const setSourceFromBlob = useImageStore((s) => s.setSourceFromBlob);
  const setSourceDirect = useImageStore((s) => s.setSourceDirect);
  const setViewerLoading = useImageStore((s) => s.setViewerLoading);
  const resetToDefault = useImageStore((s) => s.resetToDefault);

  const pushGifHistory = useGalleryStore((s) => s.pushGifHistory);
  const pushHistory = useGalleryStore((s) => s.pushHistory);

  const setGifFrames = useGifStore((s) => s.setFrames);
  const setDecoding = useGifStore((s) => s.setDecoding);
  const setPlaying = useGifStore((s) => s.setPlaying);
  const clearGifFrames = useGifStore((s) => s.clearFrames);

  const webcamActive = useWebcamStore((s) => s.active);
  const webcamStarting = useWebcamStore((s) => s.starting);
  const webcamError = useWebcamStore((s) => s.error);
  const startWebcam = useWebcamStore((s) => s.startWebcam);
  const stopWebcam = useWebcamStore((s) => s.stopWebcam);

  const doImport = useCallback(
    async (blob, name) => {
      if (isGifFile({ type: blob?.type, name })) {
        setDecoding(true);
        setViewerLoading(true);
        try {
          const decoded = await decodeGifWithWorker(blob);
          if (!decoded.frames.length) {
            throw new Error('GIF decode returned no frames.');
          }

          setGifFrames(decoded.frames, decoded.loop);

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

      if (isWebpFile({ type: blob?.type, name })) {
        const animDataUrl = await blobToDataUrl(blob);
        const previewSrc = await getStaticPreviewFromBlob(blob);
        await setSourceFromBlob(blob, name, { skipHistory: true });
        pushGifHistory(previewSrc, name, animDataUrl);
        return;
      }

      await setSourceFromBlob(blob, name);
    },
    [clearGifFrames, pushGifHistory, setGifFrames, setSourceFromBlob, setDecoding, setViewerLoading],
  );

  const confirmVideoImport = useCallback(
    async (frames, name, options = {}) => {
      setPendingVideo(null);
      setViewerLoading(true);
      setDecoding(true);
      try {
        const { rgbaFrameToPngBlob, blobToDataUrl } = await import('../utils/gifDecodeUtils');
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
    [pushHistory, setDecoding, setGifFrames, setPlaying, setSourceFromBlob, setViewerLoading],
  );

  const importMultiImages = useCallback(
    async (files) => {
      setViewerLoading(true);
      setDecoding(true);
      try {
        const { loadImagesAsFrames } = await import('../utils/videoDecodeUtils');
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
    [pushGifHistory, setDecoding, setGifFrames, setPlaying, setSourceFromBlob, setViewerLoading],
  );

  const importWithSizeCheck = useCallback(
    async (blob, name) => {
      const dims = await getImageDimensions(blob);
      const pixelCount = dims.width * dims.height;

      if (pixelCount > LARGE_IMAGE_THRESHOLD) {
        setPendingImport({ file: blob, name, dims });
        return;
      }

      await doImport(blob, name);
    },
    [doImport],
  );

  const confirmImport = useCallback(
    async (blob, name) => {
      setPendingImport(null);
      await doImport(blob, name);
    },
    [doImport],
  );

  const importFromFile = useCallback(
    async (file) => {
      try {
        await validateImageFile(file);
        const rawName =
          typeof file.name === 'string' && file.name ? file.name : buildClipboardFileName(file.type || 'image/png');
        const name = stripExtension(rawName);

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
    [importWithSizeCheck],
  );

  const handleFilePickerChange = async (event) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) {
      notify('No file selected. Please choose a media file.', 'warning');
      return;
    }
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
      if (!item) {
        notify('Clipboard does not contain an image.', 'warning');
        return;
      }

      event.preventDefault();

      const blob = item.getAsFile();
      if (!blob) {
        notify('Clipboard image data is not readable.', 'error');
        return;
      }

      await importFromFile(blob);
    },
    [importFromFile],
  );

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
      if (!imageType) {
        notify('No supported image type found in clipboard.', 'warning');
        return;
      }

      const blob = await imageItem.getType(imageType);
      await validateImageFile(blob);
      await importWithSizeCheck(blob, buildClipboardFileName(imageType));
    } catch (error) {
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        notify('Clipboard permission denied. Allow clipboard access and try again.', 'error');
        return;
      }
      notify('Failed to read image from clipboard.', 'error');
    }
  };

  const handleDrop = async (event) => {
    event.preventDefault();
    setIsDropActive(false);

    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) {
      notify('No file detected in drop payload.', 'warning');
      return;
    }

    if (files.length > 1) {
      await importMultiImages(files);
    } else {
      await importFromFile(files[0]);
    }
  };

  const handleWebcamToggle = async () => {
    if (webcamActive) {
      stopWebcam();
      resetToDefault();
      return;
    }

    await startWebcam();
    const state = useWebcamStore.getState();
    if (!state.active) return;
    clearGifFrames();
    setSourceDirect(WEBCAM_SOURCE, 'CAMERA', 'webcam');
    notify('CAPTURED PHOTOS WILL BE SAVED IN THE EXPORT TAB', 'info');
  };

  const handleRandomImage = async () => {
    if (isRandomLoading) return;
    setIsRandomLoading(true);
    try {
      const w = Math.floor(Math.random() * (1980 - 400 + 1)) + 400;
      const h = Math.floor(Math.random() * (1080 - 300 + 1)) + 300;
      const url = `https://picsum.photos/${w}/${h}?random=${Date.now()}`;

      const response = await fetch(url);
      if (!response.ok) {
        throw new Error('Failed to fetch image from Lorem Picsum.');
      }

      const blob = await response.blob();
      await validateImageFile(blob);
      const name = `lorem-picsum-${w}x${h}`;
      await importWithSizeCheck(blob, name);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Random image import failed.', 'error');
    } finally {
      setIsRandomLoading(false);
    }
  };

  useEffect(() => {
    const onPaste = (event) => handlePaste(event);
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handlePaste]);

  return (
    <div>
      <MacroSection title="IMPORT">
        <ControlSection label="DROP OR PASTE" className="import-dropzone-section">
          <div
            className={`${styles.dropzone}${isDropActive ? ` ${styles.active}` : ''}`}
            onDragEnter={(event) => {
              event.preventDefault();
              setIsDropActive(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setIsDropActive(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              setIsDropActive(false);
            }}
            onDrop={handleDrop}
          >
            DROP HERE OR PRESS CTRL+V
          </div>
        </ControlSection>

        <ControlSection label="IMPORT">
          <ControlGroup>
            <Button
              hasIcon
              onClick={() => inputRef.current?.click()}
            >
              <FileUp size={13} strokeWidth={1.5} />
              IMPORT FILE
            </Button>
            <Button
              hasIcon
              onClick={importFromClipboardButton}
            >
              <Clipboard size={13} strokeWidth={1.5} />
              READ CLIPBOARD
            </Button>
            <Button
              hasIcon
              onClick={handleRandomImage}
              disabled={isRandomLoading}
            >
              <Dices size={13} strokeWidth={1.5} />
              {isRandomLoading ? 'LOADING...' : 'RANDOM IMAGE'}
            </Button>
            <Button
              hasIcon
              variant={webcamActive ? 'danger' : 'default'}
              onClick={handleWebcamToggle}
              disabled={webcamStarting}
            >
              {webcamActive ? <CameraOff size={13} strokeWidth={1.5} /> : <Camera size={13} strokeWidth={1.5} />}
              {webcamStarting ? 'STARTING...' : webcamActive ? 'STOP CAMERA' : 'START CAMERA'}
            </Button>
          </ControlGroup>
          {webcamError && (
            <p className={styles.status}>{webcamError}</p>
          )}
          <input
            ref={inputRef}
            type='file'
            name='imageFileInput'
            id='image-file-input'
            accept={INPUT_ACCEPT}
            multiple
            onChange={handleFilePickerChange}
            style={{ display: 'none' }}
            aria-label='Select image file'
          />
        </ControlSection>

        {webcamActive && <WebcamSection />}
      </MacroSection>

      <MacroSection title="GALLERY">
        <SourceSection />
        <GallerySection />
      </MacroSection>

      <MacroSection title="SETTINGS">
        <CoreSettingsToggles />
      </MacroSection>

      {pendingImport && (
        <LargeImageDialog
          file={pendingImport.file}
          name={pendingImport.name}
          dims={pendingImport.dims}
          onConfirm={confirmImport}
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
    </div>
  );
}
