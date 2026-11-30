import { useState } from 'react';
import { Copy, Check, Download } from 'lucide-react';
import { exportToHex, normalizeHex, toSafeFileBaseName } from '../../utils/paletteFormatUtils';
import { getHexTextStyle } from '../../utils/colorConversions';
import { copyTextToClipboard } from '../../utils/importUtils';
import { notify } from '../../stores/ui/popupStore';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import TextInput from '../ui/TextInput';
import styles from './PaletteImportModal.module.css';

export default function PaletteExportModal({
  isOpen,
  onClose,
  colors = [],
  defaultName = 'palette',
}) {
  const [prevDefaultName, setPrevDefaultName] = useState(defaultName);
  const [paletteName, setPaletteName] = useState(defaultName || 'palette');
  const [withHash, setWithHash] = useState(false);
  const [isCopied, setIsCopied] = useState(false);

  if (defaultName !== prevDefaultName) {
    setPrevDefaultName(defaultName);
    setPaletteName(defaultName || 'palette');
  }

  if (!isOpen) return null;

  // Only valid colors are previewed and exported.
  const validColors = (Array.isArray(colors) ? colors : []).map(normalizeHex).filter(Boolean);
  const hasColors = validColors.length > 0;
  const hexLines = exportToHex(validColors, { withHash });

  const cleanFileName = toSafeFileBaseName(paletteName, 'palette');

  const handleCopy = async () => {
    if (!hasColors) return;
    try {
      await copyTextToClipboard(hexLines);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      notify('Could not copy the palette to the clipboard.', 'error');
    }
  };

  const handleDownload = () => {
    if (!hasColors) return;
    try {
      const blob = new Blob([hexLines], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${cleanFileName}.hex`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      // Revoking synchronously can cancel the download in some browsers.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      notify('Could not save the palette file.', 'error');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="EXPORT PALETTE"
      titleId="palette-export-title"
    >

        {/* Swatches preview */}
        {!hasColors && (
          <div className={styles.error} role="alert">
            This palette has no colors to export.
          </div>
        )}
        {hasColors && (
          <div className={styles['preview-section']} style={{ borderTop: 'none', paddingTop: 0 }}>
            <div className={styles['preview-head']}>
              <span>PALETTE SWATCHES</span>
              <span>{validColors.length} COLORS</span>
            </div>
            <div className={styles['swatches-grid']}>
              {validColors.map((hex, idx) => (
                <div
                  key={`${hex}-${idx}`}
                  className={styles.swatch}
                  style={getHexTextStyle(hex)}
                  title={hex.toUpperCase()}
                >
                  {hex.toUpperCase()}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Text Area with formatted hex data */}
        <div className={styles['textarea-wrap']}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2px' }}>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-subtle)', letterSpacing: '0.05em' }}>
              HEX DATA
            </span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: 'var(--text-xs)', color: 'var(--color-text-subtle)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={withHash}
                onChange={(e) => setWithHash(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              Include '#' prefix
            </label>
          </div>
          <textarea
            className={styles.textarea}
            value={hexLines}
            readOnly
            spellCheck={false}
            style={{ height: '7rem' }}
            onClick={(e) => e.target.select()}
          />
        </div>

        {/* File Name */}
        <div className={styles['name-row']}>
          <label htmlFor="palette-export-name-input">FILE NAME</label>
          <TextInput
            id="palette-export-name-input"
            value={paletteName}
            onChange={(e) => setPaletteName(e.target.value)}
            maxLength={64}
            suffix=".hex"
          />
        </div>

        {/* Footer Actions */}
        <div className={styles.actions}>
          <Button onClick={onClose}>
            CANCEL
          </Button>
          <Button
            hasIcon
            disabled={!hasColors}
            onClick={handleCopy}
          >
            {isCopied ? <Check size={12} /> : <Copy size={12} />}
            {isCopied ? 'COPIED!' : 'COPY'}
          </Button>
          <Button
            hasIcon
            disabled={!hasColors}
            onClick={handleDownload}
          >
            <Download size={12} />
            SAVE .HEX
          </Button>
        </div>
    </Modal>
  );
}
