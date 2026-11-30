import { useEffect, useState } from 'react';
import { Save, Copy, FlipHorizontal, SwitchCamera, Zap } from 'lucide-react';
import ToggleGroup from '../ui/ToggleGroup';
import Button from '../ui/Button';
import ControlSection, { ControlGroup } from '../ui/ControlSection';
import useWebcamStore from '../../stores/media/webcamStore';
import {
  compositeWithWatermark,
  getExportCanvasOrThrow,
  saveCanvasAsPng,
  copyCanvasToClipboard,
} from '../../utils/importUtils';
import styles from './WebcamSection.module.css';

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
      <ControlSection label="CAMERA CONTROLS">
        <ControlGroup>
          <Button
            active={facingMode === 'environment'}
            className={`${styles['import-btn']} ${styles['cam-facing-btn']}`}
            onClick={toggleFacingMode}
            disabled={starting}
            title='Switch between front and back camera'
          >
            <SwitchCamera size={13} strokeWidth={1.5} />
            {facingMode === 'user' ? 'CAM: FRONT' : 'CAM: REAR'}
          </Button>
          {torchSupported && (
            <Button
              active={torchOn}
              className={styles['import-btn']}
              onClick={toggleTorch}
              title='Toggle camera torch / flashlight'
            >
              <Zap size={13} strokeWidth={1.5} className={torchOn ? 'fill-current' : ''} />
              {torchOn ? 'TORCH: ON' : 'TORCH: OFF'}
            </Button>
          )}
          <Button
            active={mirrored}
            className={styles['import-btn']}
            onClick={toggleMirrored}
            title='Mirror video horizontally'
          >
            <FlipHorizontal size={13} strokeWidth={1.5} />
            FLIP
          </Button>
          <Button
            className={styles['import-btn']}
            onClick={handleSaveScreenshot}
            disabled={!frameReady}
            title={!frameReady ? 'Waiting for first rendered frame…' : undefined}
          >
            <Save size={13} strokeWidth={1.5} />
            SAVE SHOT
          </Button>
          <Button
            className={styles['import-btn']}
            onClick={handleCopyScreenshot}
            disabled={!frameReady}
            title={!frameReady ? 'Waiting for first rendered frame…' : undefined}
          >
            <Copy size={13} strokeWidth={1.5} />
            COPY SHOT
          </Button>
        </ControlGroup>
        {error && <p className={styles.status}>{error}</p>}
        {!error && status && <p className={styles.status}>{status}</p>}
      </ControlSection>

      <ControlSection label="TARGET FPS">
        <ToggleGroup
          options={FPS_OPTIONS}
          value={targetFps}
          onChange={setTargetFps}
          ariaLabel="Target camera FPS"
        />
      </ControlSection>
    </>
  );
}
