import { useEffect, useState } from 'react';
import usePopupStore from '../../../stores/ui/popupStore';
import styles from './styles/PopupMessage.module.css';

export default function PopupMessage() {
  const message = usePopupStore((s) => s.message);
  const visible = usePopupStore((s) => s.visible);
  const type = usePopupStore((s) => s.type);
  const hidePopup = usePopupStore((s) => s.hidePopup);

  const [renderedMessage, setRenderedMessage] = useState(message);
  const [animState, setAnimState] = useState('hidden'); // 'entering' | 'visible' | 'exiting' | 'hidden'

  useEffect(() => {
    if (visible) {
      queueMicrotask(() => {
        setRenderedMessage(message);
        setAnimState('entering');
      });
      const timer = setTimeout(() => setAnimState('visible'), 50);
      return () => clearTimeout(timer);
    } else {
      queueMicrotask(() => {
        setAnimState((prev) => (prev === 'visible' || prev === 'entering' ? 'exiting' : prev));
      });
      const timer = setTimeout(() => setAnimState('hidden'), 350);
      return () => clearTimeout(timer);
    }
  }, [visible, message]);

  if (animState === 'hidden' || !renderedMessage) return null;

  return (
    <div
      className={`${styles['popup-message-overlay']} ${styles[`popup-message--${type}`] || ''} ${styles[`popup-message--${animState}`] || ''}`}
      role='status'
      aria-live='polite'
      onClick={hidePopup}
    >
      <span className={styles['popup-message-text']}>{renderedMessage}</span>
    </div>
  );
}
