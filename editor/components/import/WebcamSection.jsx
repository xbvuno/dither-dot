import { useEffect, useState } from 'react';
import { Save, Copy, FlipHorizontal, SwitchCamera, Zap } from 'lucide-react';
import OptionGroup from '../ui/shared/OptionGroup';
import useWebcamStore from '../../stores/media/webcamStore';
import {
  compositeWithWatermark,
  getExportCanvasOrThrow,
  saveCanvasAsPng,
  copyCanvasToClipboard,
} from '../../utils/importUtils';
import controlStyles from '../../styles/controls.module.css';
import importExportStyles from '../../styles/importExport.module.css';

const FPS_OPTIONS = [5, 10, 15, 20, 30];

export default function WebcamSection() {
  const starting = useWebcamStore((s) => s.starting);
  const frameReady = useWebcamStore((s) => s.frameReady);
  const error = useWebcamStore((s) => s.error);
  const mirrored = useWebcamStore((s) => s.mirrored);
  const facingMode = useWebcamStore((s) => s.facingMode);
  const targetFps = useWebcamStore((s) => s.targetFps);
  const torchSupported = useWebcamStore((s) => s.torchSupported);
  const torchOn = useWebcamStore((s) => s.torchOn);
  const toggleMirrored = useWebcamStore((s) => s.toggleMirrored);
  const toggleFacingMode = useWebcamStore((s) => s.toggleFacingMode);
  const toggleTorch = useWebcamStore((s) => s.toggleTorch);
  const setTargetFps = useWebcamStore((s) => s.setTargetFps);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!status) return undefined;

    const timeoutId = window.setTimeout(() => setStatus(null), 3000);
    return () => window.clearTimeout(timeoutId);
  }, [status]);

  const withOutputCanvas = async (action) => {
    try {
      const canvas = await compositeWithWatermark(getExportCanvasOrThrow());
      await action(canvas);
      setStatus(null);
    } catch (cameraError) {
      const message = cameraError instanceof Error ? cameraError.message : 'Camera screenshot failed.';
      setStatus(message);
    }
  };

  const handleSaveScreenshot = async () => {
    await withOutputCanvas((canvas) => saveCanvasAsPng(canvas, `webcam-screenshot-${Date.now()}`));
  };

  const handleCopyScreenshot = async () => {
    await withOutputCanvas(copyCanvasToClipboard);
  };

  return (
    <>
      <div className={controlStyles['bv-section']}>
        <p className={controlStyles['bv-label']}>CAMERA CONTROLS</p>
        <div className={controlStyles['bv-option-group']}>
          <button
            type='button'
            className={`${controlStyles['bv-option-btn']} ${importExportStyles['import-btn']} ${importExportStyles['cam-facing-toggle-btn']}${facingMode === 'environment' ? ` ${controlStyles.active}` : ''}`}
            onClick={toggleFacingMode}
            disabled={starting}
            title='Switch between front and back camera'
          >
            <SwitchCamera size={13} strokeWidth={1.5} />
            {facingMode === 'user' ? 'CAM: FRONT' : 'CAM: REAR'}
          </button>
          {torchSupported && (
            <button
              type='button'
              className={`${controlStyles['bv-option-btn']} ${importExportStyles['import-btn']}${torchOn ? ` ${controlStyles.active}` : ''}`}
              onClick={toggleTorch}
              title='Toggle camera torch / flashlight'
            >
              <Zap size={13} strokeWidth={1.5} className={torchOn ? 'fill-current' : ''} />
              {torchOn ? 'TORCH: ON' : 'TORCH: OFF'}
            </button>
          )}
          <button
            type='button'
            className={`${controlStyles['bv-option-btn']} ${importExportStyles['import-btn']}${mirrored ? ` ${controlStyles.active}` : ''}`}
            onClick={toggleMirrored}
            title='Mirror video horizontally'
          >
            <FlipHorizontal size={13} strokeWidth={1.5} />
            FLIP
          </button>
          <button
            type='button'
            className={`${controlStyles['bv-option-btn']} ${importExportStyles['import-btn']}`}
            onClick={handleSaveScreenshot}
            disabled={!frameReady}
            title={!frameReady ? 'Waiting for first rendered frame…' : undefined}
          >
            <Save size={13} strokeWidth={1.5} />
            SAVE SHOT
          </button>
          <button
            type='button'
            className={`${controlStyles['bv-option-btn']} ${importExportStyles['import-btn']}`}
            onClick={handleCopyScreenshot}
            disabled={!frameReady}
            title={!frameReady ? 'Waiting for first rendered frame…' : undefined}
          >
            <Copy size={13} strokeWidth={1.5} />
            COPY SHOT
          </button>
        </div>
        {error && <p className={importExportStyles['import-export-status']}>{error}</p>}
        {!error && status && <p className={importExportStyles['import-export-status']}>{status}</p>}
      </div>

      <div className={controlStyles['bv-section']}>
        <p className={controlStyles['bv-label']}>TARGET FPS</p>
        <OptionGroup
          options={FPS_OPTIONS}
          value={targetFps}
          onChange={setTargetFps}
          ariaLabel="Target camera FPS"
        />
      </div>
    </>
  );
}
