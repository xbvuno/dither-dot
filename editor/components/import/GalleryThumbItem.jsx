import { useState } from 'react';
import { Film, Trash2 } from 'lucide-react';
import styles from './style/GalleryThumbItem.module.css';

export default function GalleryThumbItem({ item, isActive, onSelect, onDelete, showDelete = true }) {
  const [hovered, setHovered] = useState(false);
  const displaySrc = hovered && item.gifDataUrl ? item.gifDataUrl : item.src;
  const isAnimated = item.kind === 'gif' || Boolean(item.gifDataUrl);

  return (
    <div
      className={`${styles['gallery-thumb-wrap']}${isActive ? ` ${styles['gallery-thumb-wrap--active']}` : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type='button'
        className={`${styles['gallery-thumb']}${isActive ? ` ${styles['gallery-thumb--active']}` : ''}`}
        onClick={onSelect}
        title={item.name}
      >
        <img src={displaySrc} alt={item.name} draggable={false} />
        <span className={styles['gallery-thumb-label']}>{item.name}</span>
        {isAnimated && (
          <span className={styles['gallery-thumb-anim-badge']} aria-hidden='true'>
            <Film size={14} strokeWidth={1.5} />
          </span>
        )}
      </button>
      {showDelete && (
        <button
          type='button'
          className={styles['gallery-thumb-delete']}
          onClick={onDelete}
          title={`Delete ${item.name}`}
          aria-label={`Delete ${item.name}`}
        >
          <Trash2 size={14} strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}
