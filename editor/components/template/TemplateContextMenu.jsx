import { useState, useRef, useEffect } from 'react';
import { Copy, Clipboard } from 'lucide-react';
import { notify } from '../../stores/ui/popupStore';
import { copyTextToClipboard } from '../../utils/importUtils';
import styles from './TemplateContextMenu.module.css';

export default function TemplateContextMenu({ x, y, tpl, onClose, onApplyTemplate }) {
  const menuRef = useRef(null);
  const [coords, setCoords] = useState({ x, y });

  useEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 8;
    const maxY = window.innerHeight - rect.height - 8;
    setCoords({
      x: Math.max(8, Math.min(x, maxX)),
      y: Math.max(8, Math.min(y, maxY)),
    });
  }, [x, y]);

  useEffect(() => {
    const handleClose = () => onClose();
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };

    window.addEventListener('click', handleClose);
    window.addEventListener('contextmenu', handleClose);
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('click', handleClose);
      window.removeEventListener('contextmenu', handleClose);
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const handleCopyJson = async (e) => {
    e.stopPropagation();
    onClose();
    try {
      const jsonString = JSON.stringify(tpl, null, 2);
      await copyTextToClipboard(jsonString);
      notify('TEMPLATE JSON COPIED', 'success');
    } catch (err) {
      console.error('[COPY TEMPLATE JSON ERROR]', err);
      notify('FAILED TO COPY JSON', 'error');
    }
  };

  const handlePasteJson = async (e) => {
    e.stopPropagation();
    onClose();
    try {
      let text = '';
      if (navigator.clipboard?.readText) {
        try {
          text = await navigator.clipboard.readText();
        } catch {
          // ignore permission errors and fallback
        }
      }
      if (!text) {
        text = window.prompt('Paste Template JSON:') || '';
      }
      if (!text || !text.trim()) return;

      const parsed = JSON.parse(text.trim());
      if (!parsed || typeof parsed !== 'object' || (!parsed.palette && !parsed.dither && !parsed.params)) {
        notify('INVALID TEMPLATE JSON', 'error');
        return;
      }

      const normalized = {
        id: 'current',
        name: 'CURRENT',
        author: 'you',
        palette: parsed.palette || { id: null, name: 'Current', colors: [], colorCount: 8 },
        dither: parsed.dither || { enabled: true, method: 'floyd_steinberg', amount: 0.65, matrixScale: 1.0, seed: 1.0 },
        params: parsed.params || {},
        pinnedIds: Array.isArray(parsed.pinnedIds) ? parsed.pinnedIds : [],
      };

      onApplyTemplate(normalized);
    } catch (err) {
      console.error('[PASTE TEMPLATE JSON ERROR]', err);
      notify('INVALID TEMPLATE JSON', 'error');
    }
  };

  const isCurrent = tpl?.id === 'current' || tpl?.id === 'custom';

  return (
    <div
      ref={menuRef}
      className={styles.menu}
      style={{ left: `${coords.x}px`, top: `${coords.y}px` }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      role='menu'
      aria-label='Template Actions'
    >
      <button
        type='button'
        className={styles.item}
        onClick={handleCopyJson}
        role='menuitem'
      >
        <Copy size={13} strokeWidth={1.5} />
        <span>COPY JSON</span>
      </button>

      {isCurrent && (
        <button
          type='button'
          className={styles.item}
          onClick={handlePasteJson}
          role='menuitem'
        >
          <Clipboard size={13} strokeWidth={1.5} />
          <span>PASTE JSON</span>
        </button>
      )}
    </div>
  );
}
