import { useRef, useState, useTransition } from 'react';
import { Upload, FileCode } from 'lucide-react';
import {
  detectAndParsePalette,
  looksBinary,
  MAX_PALETTE_COLORS,
  MAX_PALETTE_FILE_BYTES,
  MAX_PALETTE_NAME_LENGTH,
} from '../../utils/paletteFormatUtils';
import { getHexTextStyle } from '../../utils/colorConversions';
import { getExportBaseName } from '../../utils/importUtils';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import TextInput from '../ui/TextInput';
import styles from './PaletteImportModal.module.css';

function cleanBaseName(fileName = '') {
  return getExportBaseName(fileName, 'Imported Palette').slice(0, MAX_PALETTE_NAME_LENGTH);
}

function decodeText(buffer) {
  try {
    return new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
}

export default function PaletteImportModal({ isOpen, onClose, onImport }) {
  const [rawText, setRawText] = useState('');
  const [paletteName, setPaletteName] = useState('Imported Palette');
  const [parsedColors, setParsedColors] = useState([]);
  const [errorMsg, setErrorMsg] = useState(null);
  const [warningMsg, setWarningMsg] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [, startTransition] = useTransition();

  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);
  // Only the most recent file read may update the modal.
  const fileRequestRef = useRef(0);

  const applyResult = (result, { keepName = false } = {}) => {
    const colors = Array.isArray(result.colors) ? result.colors : [];
    setParsedColors(colors);
    if (result.name && (colors.length > 0 || keepName)) {
      setPaletteName(result.name);
    }
    setErrorMsg(result.error || (colors.length < 2 ? 'No valid colors recognized.' : null));
    setWarningMsg(result.warning || null);
  };

  const updateParsedData = (text, fallbackName) => {
    if (!text.trim()) {
      setParsedColors([]);
      setErrorMsg(null);
      setWarningMsg(null);
      return;
    }
    applyResult(detectAndParsePalette(text, fallbackName || paletteName));
  };

  const handleTextChange = (event) => {
    const text = event.target.value;
    fileRequestRef.current++;
    setRawText(text);
    startTransition(() => {
      updateParsedData(text, paletteName);
    });
  };

  const handleFileProcess = async (file) => {
    if (!file) return;

    const requestId = ++fileRequestRef.current;
    const fileName = String(file.name || 'file');
    const baseName = cleanBaseName(fileName);

    if (file.size > MAX_PALETTE_FILE_BYTES) {
      setRawText('');
      applyResult({
        colors: [],
        error: `"${fileName}" is too large (${Math.round(file.size / 1024)} KB). Palette files must be under ${Math.round(MAX_PALETTE_FILE_BYTES / 1024)} KB.`,
      });
      return;
    }

    try {
      // Read every file as bytes: the format is detected from the content,
      // so a binary .act renamed to .pal (or a text palette named .act) works.
      const buffer = await file.arrayBuffer();
      if (requestId !== fileRequestRef.current) return;
      const result = detectAndParsePalette(buffer, baseName);
      const text = result.format === 'ACT (Adobe)' ? '' : decodeText(buffer);
      setRawText(text && !looksBinary(text) ? text : `[Binary file: ${fileName}]`);
      applyResult(result, { keepName: true });
    } catch {
      if (requestId !== fileRequestRef.current) return;
      setParsedColors([]);
      setWarningMsg(null);
      setErrorMsg(`Failed to read "${fileName}".`);
    }
  };

  const handleFileInputChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      handleFileProcess(file);
    }
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (event) => {
    event.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      handleFileProcess(file);
    }
  };

  const handleConfirm = () => {
    if (parsedColors.length < 2) return;
    onImport(parsedColors, paletteName || 'Imported Palette');
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="IMPORT PALETTE"
      titleId="palette-import-title"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
        {/* Dropzone & Browse button */}
        <div
          className={`${styles.dropzone}${isDragging ? ` ${styles.dragging}` : ''}`}
          onClick={() => fileInputRef.current?.click()}
        >
          <div className={styles['drop-hint']}>
            <Upload size={14} />
            <span>Drop .hex, .pal, .gpl, .json, .act or click to open</span>
          </div>
          <Button
            hasIcon
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
          >
            <FileCode size={12} />
            OPEN FILE
          </Button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".hex,.pal,.gpl,.json,.txt,.act,text/plain,application/json"
          style={{ display: 'none' }}
          onChange={handleFileInputChange}
          aria-label="Upload palette file"
        />

        {/* Text Area for Pasting */}
        <div className={styles['textarea-wrap']}>
          <textarea
            ref={textareaRef}
            className={styles.textarea}
            placeholder="Paste .hex, .pal (JASC/Paint.NET), .gpl (GIMP), JSON or hex color list here..."
            value={rawText}
            onChange={handleTextChange}
            spellCheck={false}
            autoFocus
          />
          <div className={styles['info-row']}>
            <span>Supports: .HEX, .PAL (JASC & Paint.NET), .GPL (GIMP), .JSON</span>
            {parsedColors.length > 0 && (
              <span>{parsedColors.length} COLORS DETECTED</span>
            )}
          </div>
        </div>

        {/* Palette Name */}
        <div className={styles['name-row']}>
          <label htmlFor="palette-import-name-input">PALETTE NAME</label>
          <TextInput
            id="palette-import-name-input"
            value={paletteName}
            onChange={(e) => setPaletteName(e.target.value)}
            maxLength={MAX_PALETTE_NAME_LENGTH}
          />
        </div>

        {/* Error notification if any */}
        {errorMsg && (
          <div className={styles.error} role="alert">
            {errorMsg}
          </div>
        )}
        {!errorMsg && warningMsg && (
          <div className={styles.warning} role="status">
            {warningMsg}
          </div>
        )}

        {/* Swatches preview */}
        {parsedColors.length > 0 && (
          <div className={styles['preview-section']}>
            <div className={styles['preview-head']}>
              <span>PREVIEW SWATCHES</span>
              <span>{parsedColors.length} / {MAX_PALETTE_COLORS} max</span>
            </div>
            <div className={styles['swatches-grid']}>
              {parsedColors.map((hex, idx) => (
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

        {/* Footer Actions */}
        <div className={styles.actions}>
          <Button onClick={onClose}>
            CANCEL
          </Button>
          <Button
            disabled={parsedColors.length < 2}
            onClick={handleConfirm}
          >
            IMPORT {parsedColors.length >= 2 ? `(${parsedColors.length})` : ''}
          </Button>
        </div>
    </Modal>
  );
}
