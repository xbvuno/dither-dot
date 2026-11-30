import { useState, useCallback } from 'react';
import { Aperture, Zap } from 'lucide-react';
import useWebcamStore from '../../stores/media/webcamStore';
import { snapshotOutputCanvas } from '../../utils/importUtils';
import { notify } from '../../stores/ui/popupStore';
import { triggerHapticPulse } from '../../utils/haptics';
import snapSound from '../../assets/sounds/snap.mp3';
import Button from '../ui/Button';
import { ControlLabel } from '../ui/ControlSection';
import styles from './CameraControlsBar.module.css';
import useShortcut from '../../hooks/useShortcut';
import { SCOPE, PRIORITY_OVER_FOCUS } from '../../services/shortcuts';

export default function CameraControlsBar() {
  const active = useWebcamStore((s) => s.active);
  const shoots = useWebcamStore((s) => s.shoots) || [];
  const addShoot = useWebcamStore((s) => s.addShoot);
  const torchSupported = useWebcamStore((s) => s.torchSupported);
  const torchOn = useWebcamStore((s) => s.torchOn);
  const toggleTorch = useWebcamStore((s) => s.toggleTorch);
  const [capturing, setCapturing] = useState(false);

  const playSnapSound = () => {
    try {
      const audio = new Audio(snapSound);
      audio.volume = 0.6;
      audio.play().catch(() => {});
    } catch {
      // Ignore audio policy errors
    }
  };

  const handleTakeShoot = useCallback(async () => {
    if (capturing) return;
    if (!useWebcamStore.getState().frameReady) {
      notify('The camera is not ready yet.', 'warning');
      return;
    }
    setCapturing(true);
    triggerHapticPulse(25);
    playSnapSound();

    try {
      // A copy: the output canvas is redrawn on every camera frame.
      const canvas = snapshotOutputCanvas();
      const dataUrl = canvas.toDataURL('image/png');

      const shootId = `shoot-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const timestamp = Date.now();
      const name = `camera-shoot-${timestamp}`;

      addShoot({
        id: shootId,
        dataUrl,
        canvas,
        timestamp,
        name,
      });
      notify('PHOTO CAPTURED', 'success');
    } catch (err) {
      console.error('[CAMERA SHOOT ERROR]', err);
      notify(err instanceof Error && err.message ? err.message : 'Photo capture failed.', 'error');
    } finally {
      setCapturing(false);
    }
  }, [capturing, addShoot]);

  // Space snaps while the webcam is active. It outranks the timeline (even a
  // focused one), which otherwise uses Space for play / pause.
  useShortcut(SCOPE.CAMERA, 'space', () => {
    handleTakeShoot();
  }, { enabled: active, anyModifiers: true, priority: PRIORITY_OVER_FOCUS });

  if (!active) return null;

  return (
    <div className={styles.bar} role='toolbar' aria-label='Camera Actions'>
      <Button
        hasIcon
        onClick={handleTakeShoot}
        disabled={capturing}
        title='Snap photo (Space)'
      >
        <Aperture size={15} strokeWidth={1.5} />
        SNAP
      </Button>

      {torchSupported && (
        <Button
          hasIcon
          active={torchOn}
          onClick={toggleTorch}
          title='Toggle camera torch / flashlight'
        >
          <Zap size={14} strokeWidth={1.5} />
          TORCH
        </Button>
      )}

      <ControlLabel className={styles['shoots-label']}>
        SHOOTS: {shoots?.length || 0}
      </ControlLabel>
    </div>
  );
}
