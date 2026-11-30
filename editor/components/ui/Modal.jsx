import { createPortal } from 'react-dom';
import { useShortcutLayer } from '../../hooks/useShortcut';
import styles from './Modal.module.css';

/**
 * Modal
 * Portal-based dialog primitive with backdrop click, Escape key handling, and ARIA attributes.
 */
export default function Modal({
  isOpen = true,
  onClose,
  title,
  titleId,
  headerActions,
  closeLabel = 'CLOSE',
  className = '',
  overlayClassName = '',
  children,
  ...rest
}) {
  // Captures the keyboard while open: Escape closes it, other shortcuts are blocked.
  useShortcutLayer(isOpen, onClose);

  if (!isOpen) return null;

  return createPortal(
    <div
      className={overlayClassName ? `${styles.overlay} ${overlayClassName}` : styles.overlay}
      onClick={onClose}
    >
      <section
        className={className ? `${styles.dialog} ${className}` : styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        {...rest}
      >
        {(title || headerActions) && (
          <div className={styles.header}>
            {title && (
              <h2 id={titleId} className={styles.title}>
                {title}
              </h2>
            )}
            {headerActions ?? (
              onClose && (
                <button type="button" className={styles.closeBtn} onClick={onClose}>
                  {closeLabel}
                </button>
              )
            )}
          </div>
        )}
        {children}
      </section>
    </div>,
    document.body
  );
}
