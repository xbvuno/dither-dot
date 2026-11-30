import { useEffect } from 'react';
import { createPortal } from 'react-dom';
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
  useEffect(() => {
    if (!isOpen || !onClose) return;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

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
