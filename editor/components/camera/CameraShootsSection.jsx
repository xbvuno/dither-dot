import { Trash2, Save, Copy } from 'lucide-react';
import styles from './styles/CameraShootsSection.module.css';
import controlStyles from '../../styles/controls.module.css';

export default function CameraShootsSection({
  shoots,
  onClearShoots,
  onDeleteShoot,
  onSaveShoot,
  onCopyShoot,
}) {
  return (
    <div className={`${controlStyles.section} ${styles.section}`}>
      <div className={`${controlStyles.row} ${styles.header}`}>
        <span className={controlStyles.label} style={{ margin: 0 }}>CAMERA SHOOTS ({shoots.length})</span>
        <button
          type='button'
          className={`${controlStyles.btn} ${styles.btn} ${controlStyles.danger}`}
          onClick={onClearShoots}
        >
          <Trash2 size={13} strokeWidth={1.5} />
          CLEAR ALL
        </button>
      </div>

      <div className={styles.list}>
        {shoots.map((shoot, index) => (
          <div key={shoot.id} className={styles.card}>
            <div className={styles.top}>
              <span className={`${controlStyles.label} ${styles.label}`}>
                SHOT #{shoots.length - index} • {new Date(shoot.timestamp).toLocaleTimeString()}
              </span>
              <button
                type='button'
                className={`${controlStyles.btn} ${styles.btn}`}
                onClick={() => onDeleteShoot(shoot.id)}
                title='Delete photo'
              >
                <Trash2 size={13} strokeWidth={1.5} />
              </button>
            </div>

            <img
              src={shoot.dataUrl}
              className={styles.img}
              alt={`camera shoot ${index + 1}`}
            />

            <div className={controlStyles.group}>
              <button
                type='button'
                className={`${controlStyles.btn} ${styles.btn}`}
                onClick={() => onSaveShoot(shoot)}
              >
                <Save size={13} strokeWidth={1.5} />
                SAVE
              </button>
              <button
                type='button'
                className={`${controlStyles.btn} ${styles.btn}`}
                onClick={() => onCopyShoot(shoot)}
              >
                <Copy size={13} strokeWidth={1.5} />
                COPY
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
