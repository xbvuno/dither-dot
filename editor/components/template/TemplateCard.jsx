import { useState, useEffect } from 'react';
import { generateTemplatePreview } from '../../utils/templatePreviewGenerator';
import statuePreviewUrl from '../../assets/STATUE_PREVIEW.png';
import styles from './TemplateCard.module.css';

export default function TemplateCard({ tpl, isSelected, onSelect, onContextMenu }) {
  const [previewSrc, setPreviewSrc] = useState('');

  useEffect(() => {
    let canceled = false;
    generateTemplatePreview(tpl)
      .then((url) => {
        if (!canceled && url) {
          setPreviewSrc(url);
        }
      })
      .catch(() => {});
    return () => {
      canceled = true;
    };
  }, [tpl]);

  return (
    <div
      className={`${styles.card}${isSelected ? ` ${styles.selected}` : ''}`}
      onClick={() => onSelect(tpl.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu?.(e, tpl);
      }}
      onMouseDown={(e) => {
        // Middle click: no autoscroll; the config is logged once, on auxclick.
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          console.log(`[TEMPLATE CONFIG: ${tpl.name}]`, tpl);
        }
      }}
      role='button'
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(tpl.id);
        }
      }}
    >
      <div className={styles.wrap}>
        <img
          src={previewSrc || statuePreviewUrl}
          alt={tpl.name}
          className={`${styles.img}${!previewSrc ? ` ${styles.placeholder}` : ''}`}
          loading='lazy'
        />
      </div>

      <div className={styles.bottom}>
        <span className={styles.name} title={tpl.name}>{tpl.name}</span>
        {tpl.author && <span className={styles.author}>by {tpl.author}</span>}
      </div>
    </div>
  );
}
