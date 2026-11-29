import { useState } from 'react';
import { createPortal } from 'react-dom';
import { isGifFile, getReducedDimensions, scaleDownBlob, getExportBaseName } from '../../utils/importUtils';
import { notify } from '../../stores/ui/popupStore';
import styles from './styles/LargeImageDialog.module.css';
import controlStyles from '../../styles/controls.module.css';

export default function LargeImageDialog({ file, name, dims, onConfirm, onCancel }) {
  const gif = isGifFile(file);
  const reduced = getReducedDimensions(dims.width, dims.height);
  const [isReducing, setIsReducing] = useState(false);

  const handleReduce = async () => {
    if (gif || isReducing) return;
    setIsReducing(true);
    try {
      const scaledBlob = await scaleDownBlob(file, reduced.width, reduced.height);
      const reducedName = `${getExportBaseName(name)}-${reduced.width}x${reduced.height}.png`;
      await onConfirm(scaledBlob, reducedName);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'IMAGE REDUCTION FAILED.', 'error');
    } finally {
      setIsReducing(false);
    }
  };

  const handleContinue = async () => {
    await onConfirm(file, name);
  };

  return createPortal(
    <div className={styles.overlay} onClick={onCancel}>
      <div className={styles.dialog} onClick={(event) => event.stopPropagation()}>
        <p className={styles.title}>LARGE IMAGE DETECTED</p>
        <p className={styles.dims}>CURRENT SIZE: {dims.width} x {dims.height}</p>
        <p className={styles.body}>
          LARGE IMAGE. PROCESSING MAY BE SLOW.
          {gif && <><br />GIFS WITH MANY FRAMES MAY BECOME SIGNIFICANTLY SLOWER.</>}
        </p>
        <div className={styles.actions}>
          {!gif && (
            <button
              type='button'
              className={`${controlStyles.btn} ${styles['reduce-btn']}`}
              onClick={handleReduce}
              disabled={isReducing}
            >
              {isReducing ? 'REDUCING...' : `REDUCE TO ${reduced.width}x${reduced.height}`}
            </button>
          )}
          <button
            type='button'
            className={controlStyles.btn}
            onClick={handleContinue}
            disabled={isReducing}
          >
            CONTINUE {dims.width}x{dims.height}
          </button>
          <button
            type='button'
            className={`${controlStyles.btn} ${controlStyles.danger}`}
            onClick={onCancel}
            disabled={isReducing}
          >
            CANCEL
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
