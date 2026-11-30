import { useState } from 'react';
import { Copy, Check, Download } from 'lucide-react';
import { exportToHex } from '../../utils/paletteFormatUtils';
import { getHexTextStyle } from '../../utils/colorConversions';
import { copyTextToClipboard } from '../../utils/importUtils';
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

  const hexLines = withHash
    ? colors.map((c) => (c.startsWith('#') ? c.toUpperCase() : `#${c.toUpperCase()}`)).join('\n')
    : exportToHex(colors);

  const cleanFileName = (paletteName || 'palette')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/gi, '_')
    .replace(/^_+|_+$/g, '') || 'palette';

  const handleCopy = async () => {
    await copyTextToClipboard(hexLines);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([hexLines], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${cleanFileName}.hex`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="EXPORT PALETTE"
      titleId="palette-export-title"
    >

        {/* Swatches preview */}
        {colors.length > 0 && (
          <div className={styles['preview-section']} style={{ borderTop: 'none', paddingTop: 0 }}>
            <div className={styles['preview-head']}>
              <span>PALETTE SWATCHES</span>
              <span>{colors.length} COLORS</span>
            </div>
            <div className={styles['swatches-grid']}>
              {colors.map((hex, idx) => (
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
            onClick={handleCopy}
          >
            {isCopied ? <Check size={12} /> : <Copy size={12} />}
            {isCopied ? 'COPIED!' : 'COPY'}
          </Button>
          <Button
            hasIcon
            onClick={handleDownload}
          >
            <Download size={12} />
            SAVE .HEX
          </Button>
        </div>
    </Modal>
  );
}
