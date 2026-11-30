import { useRef, useState, useTransition } from 'react';
import { Upload, FileCode } from 'lucide-react';
import { detectAndParsePalette } from '../../utils/paletteFormatUtils';
import { getHexTextStyle } from '../../utils/colorConversions';
import { getExportBaseName } from '../../utils/importUtils';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import TextInput from '../ui/TextInput';
import styles from './PaletteImportModal.module.css';

function cleanBaseName(fileName = '') {
  return getExportBaseName(fileName, 'Imported Palette');
}

export default function PaletteImportModal({ isOpen, onClose, onImport }) {
  const [rawText, setRawText] = useState('');
  const [paletteName, setPaletteName] = useState('Imported Palette');
  const [parsedColors, setParsedColors] = useState([]);
  const [errorMsg, setErrorMsg] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [, startTransition] = useTransition();

  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);

  const updateParsedData = (text, fallbackName) => {
    const result = detectAndParsePalette(text, fallbackName || paletteName);
    if (result.colors && result.colors.length > 0) {
      setParsedColors(result.colors);
      if (result.name) {
        setPaletteName(result.name);
      }
      setErrorMsg(result.error || null);
    } else {
      setParsedColors([]);
      setErrorMsg(text.trim() ? (result.error || 'No valid colors recognized.') : null);
    }
  };

  const handleTextChange = (event) => {
    const text = event.target.value;
    setRawText(text);
    startTransition(() => {
      updateParsedData(text, paletteName);
    });
  };

  const handleFileProcess = async (file) => {
    if (!file) return;

    const baseName = cleanBaseName(file.name);
    const isAct = file.name.toLowerCase().endsWith('.act');

    try {
      if (isAct) {
        const buffer = await file.arrayBuffer();
        const result = detectAndParsePalette(buffer, baseName);
        setRawText(`[Binary ACT file: ${file.name}]`);
        setPaletteName(result.name || baseName);
        setParsedColors(result.colors || []);
        setErrorMsg(result.error || null);
      } else {
        const text = await file.text();
        setRawText(text);
        updateParsedData(text, baseName);
      }
    } catch {
      setErrorMsg('Failed to read the selected file.');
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
            maxLength={64}
          />
        </div>

        {/* Error notification if any */}
        {errorMsg && (
          <div className={styles.error}>
            {errorMsg}
          </div>
        )}

        {/* Swatches preview */}
        {parsedColors.length > 0 && (
          <div className={styles['preview-section']}>
            <div className={styles['preview-head']}>
              <span>PREVIEW SWATCHES</span>
              <span>{parsedColors.length} / 64 max</span>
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
