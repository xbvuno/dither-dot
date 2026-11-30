import { createPortal } from 'react-dom';
import { X, RotateCcw } from 'lucide-react';
import SingleColorEditor from './SingleColorEditor';
import MultiColorEditor from './MultiColorEditor';
import styles from './PaletteEditorPanel.module.css';

export default function PaletteEditorPanel({
  hostElement,
  selectedColors = [],
  onUpdateSingleColor,
  onUpdateMultipleColors,
  onResetSelection,
  onClose,
}) {
  if (!hostElement || selectedColors.length === 0) return null;

  const isSingle = selectedColors.length === 1;
  const singleColor = isSingle ? selectedColors[0] : null;

  return createPortal(
    <div className={styles.panel}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles['header-actions']}>
          <span className={styles.title}>
            COLOR EDITOR
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)' }}>
          {onResetSelection && (
            <button
              type="button"
              className={styles['close-btn']}
              onClick={onResetSelection}
              title="Reset selection"
              aria-label="Reset selection"
            >
              <RotateCcw size={13} />
            </button>
          )}
          <button
            type="button"
            className={styles['close-btn']}
            onClick={onClose}
            title="Close editor"
            aria-label="Close editor"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Scrollable Content (All tools visible directly) */}
      <div className={styles.content}>
        {isSingle && singleColor && (
          <SingleColorEditor
            key={`${singleColor.id}-${singleColor.originalHex || singleColor.hex}`}
            color={singleColor.hex}
            originalColor={singleColor.originalHex || singleColor.hex}
            colorId={singleColor.id}
            onChangeColor={onUpdateSingleColor}
          />
        )}

        {!isSingle && (
          <MultiColorEditor
            key={selectedColors.map((c) => c.id).join(',')}
            selectedColors={selectedColors}
            onUpdateColors={onUpdateMultipleColors}
          />
        )}
      </div>
    </div>,
    hostElement,
  );
}
