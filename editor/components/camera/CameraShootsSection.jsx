import { Trash2, Save, Copy } from 'lucide-react';
import Button from '../ui/Button';
import ControlSection, { ControlGroup, ControlLabel, ControlRow } from '../ui/ControlSection';
import styles from './CameraShootsSection.module.css';

export default function CameraShootsSection({
  shoots,
  onClearShoots,
  onDeleteShoot,
  onSaveShoot,
  onCopyShoot,
}) {
  return (
    <ControlSection className={styles.section}>
      <ControlRow className={styles.header}>
        <ControlLabel>CAMERA SHOOTS ({shoots.length})</ControlLabel>
        <Button
          variant='danger'
          className={styles.btn}
          onClick={onClearShoots}
        >
          <Trash2 size={13} strokeWidth={1.5} />
          CLEAR ALL
        </Button>
      </ControlRow>

      <div className={styles.list}>
        {shoots.map((shoot, index) => (
          <div key={shoot.id} className={styles.card}>
            <div className={styles.top}>
              <ControlLabel className={styles.label}>
                SHOT #{shoots.length - index} • {new Date(shoot.timestamp).toLocaleTimeString()}
              </ControlLabel>
              <Button
                className={styles.btn}
                onClick={() => onDeleteShoot(shoot.id)}
                title='Delete photo'
              >
                <Trash2 size={13} strokeWidth={1.5} />
              </Button>
            </div>

            <img
              src={shoot.dataUrl}
              className={styles.img}
              alt={`camera shoot ${index + 1}`}
            />

            <ControlGroup>
              <Button
                className={styles.btn}
                onClick={() => onSaveShoot(shoot)}
              >
                <Save size={13} strokeWidth={1.5} />
                SAVE
              </Button>
              <Button
                className={styles.btn}
                onClick={() => onCopyShoot(shoot)}
              >
                <Copy size={13} strokeWidth={1.5} />
                COPY
              </Button>
            </ControlGroup>
          </div>
        ))}
      </div>
    </ControlSection>
  );
}
