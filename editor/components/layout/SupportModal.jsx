import styles from './styles/SupportModal.module.css';

export default function SupportModal({ watermarkEnabled, onSetWatermark, onClose }) {
  return (
    <div className={styles.backdrop} onClick={onClose}>
      <section
        className={styles.modal}
        role='dialog'
        aria-modal='true'
        aria-labelledby='header-modal-title'
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.top}>
          <h2 id='header-modal-title'>SUPPORT</h2>
          <button type='button' className={styles.close} onClick={onClose}>
            CLOSE
          </button>
        </div>
        <div className={styles['support-block']}>
          <p className={styles['setting-label']}>SUPPORT DITHER-DOT</p>
          <p>
            Support link: <a href='https://ko-fi.com/xbvuno' target='_blank' rel='noreferrer'>ko-fi.com/xbvuno</a>
          </p>
          <p>
            The watermark can be disabled for free. If you want, you can also support directly via Ko-fi.
          </p>
        </div>

        <div className={styles.setting}>
          <span className={styles['setting-label']}>WATERMARK</span>
          <div className={styles['toggle-group']}>
            <button
              type='button'
              className={styles.toggle}
              aria-pressed={watermarkEnabled}
              onClick={() => onSetWatermark(true)}
            >
              ON
            </button>
            <button
              type='button'
              className={styles.toggle}
              aria-pressed={!watermarkEnabled}
              onClick={() => onSetWatermark(false)}
            >
              OFF
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
