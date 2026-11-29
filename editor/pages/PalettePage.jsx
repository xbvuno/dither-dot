import { useCallback, useEffect, useMemo, useState } from 'react';
import { X, Plus } from 'lucide-react';
import usePaletteStore, { EXTRACT_METHOD } from '../stores/data/paletteStore';
import SliderBundle from '../components/ui/shared/SliderBundle';
import OptionGroup from '../components/ui/shared/OptionGroup';
import MacroSection from '../components/ui/MacroSection';
import PaletteImportModal from '../components/palette/PaletteImportModal';
import PaletteExportModal from '../components/palette/PaletteExportModal';
import PaletteEditorPanel from '../components/palette/PaletteEditorPanel';
import useAccordion from '../hooks/useAccordion';
import styles from './style/PalettePage.module.css';
import controlStyles from '../styles/controls.module.css';
import editorStyles from '../components/palette/style/PaletteEditorPanel.module.css';
import modalStyles from '../components/palette/style/PaletteImportModal.module.css';
import asideStyles from '../components/layout/style/Aside.module.css';

/* ---------------------------------- */
/* PALETTE SIZE                        */
/* ---------------------------------- */

function ColorCountSection() {
  const colorCount = usePaletteStore(s => s.colorCount);
  const setColorCount = usePaletteStore(s => s.setColorCount);

  return (
    <div className={controlStyles['bv-section']}>
      <p className={controlStyles['bv-label']}>PALETTE SIZE</p>
      <SliderBundle
        label="COLORS"
        min={2}
        max={64}
        step={1}
        defaultValue={8}
        value={colorCount}
        onChange={setColorCount}
        pinId="palette:colorCount"
      />
    </div>
  );
}

/* ---------------------------------- */
/* PALETTE TYPE & METHOD SELECTOR     */
/* ---------------------------------- */

const PALETTE_TYPE_OPTIONS = [
  { value: 'generated', label: 'GENERATED' },
  { value: 'custom', label: 'CUSTOM' },
];

const GENERATED_METHODS = [
  { value: EXTRACT_METHOD.MEDIAN_CUT, label: 'MEDIAN CUT' },
  { value: EXTRACT_METHOD.OCTREE, label: 'OCTREE' },
  { value: EXTRACT_METHOD.KMEANS, label: 'K-MEANS' },
];

function PaletteTypeAndMethodSection() {
  const method = usePaletteStore(s => s.method);
  const setMethod = usePaletteStore(s => s.setMethod);
  const isCustom = method === EXTRACT_METHOD.CUSTOM;

  const handleSelectType = (targetType) => {
    if (targetType === 'custom') {
      if (!isCustom) {
        setMethod(EXTRACT_METHOD.CUSTOM);
      }
    } else {
      if (isCustom) {
        setMethod(EXTRACT_METHOD.OCTREE);
      }
    }
  };

  return (
    <>
      <div className={controlStyles['bv-section']}>
        <div className={controlStyles['bv-controls-row']}>
          <span className={controlStyles['bv-label']}>TYPE</span>
          <OptionGroup
            options={PALETTE_TYPE_OPTIONS}
            value={isCustom ? 'custom' : 'generated'}
            onChange={handleSelectType}
            ariaLabel="Palette type"
          />
        </div>
      </div>

      {!isCustom && (
        <div className={controlStyles['bv-section']}>
          <p className={controlStyles['bv-label']}>METHOD</p>
          <OptionGroup
            options={GENERATED_METHODS}
            value={method}
            onChange={setMethod}
            ariaLabel="Palette generation method"
          />
        </div>
      )}
    </>
  );
}

function getHexTextColor(hex) {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#12120F';

  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.58 ? '#12120F' : '#EEEEDF';
}

function ColorEntry({ color }) {
  const textColor = getHexTextColor(color.hex);

  return (
    <div
      className={`${styles['palette-color-chip']}${color.hidden ? ` ${styles['palette-color-chip--hidden']}` : ''}`}
      style={{ backgroundColor: color.hex, color: textColor }}
      title={color.hidden ? `${color.hex} (hidden)` : color.hex}
    >
      {color.hex.toUpperCase()}
    </div>
  );
}

function CustomColorSwatch({ color, selected, onSelect, onRemoveColor, onDropColor }) {
  const textColor = getHexTextColor(color.hex);

  return (
    <div
      role="button"
      tabIndex={0}
      className={`${styles['palette-custom-swatch']}${selected ? ` ${styles['palette-custom-swatch--selected']}` : ''}${color.hidden ? ` ${styles['palette-custom-swatch--hidden']}` : ''}`}
      style={{ backgroundColor: color.hex, color: textColor }}
      draggable
      onClick={(e) => onSelect(color.id, e)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(color.id, event);
        }
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', String(color.id));
        event.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }}
      onDrop={(event) => {
        event.preventDefault();
        const fromId = event.dataTransfer.getData('text/plain');
        onDropColor(Number(fromId), color.id);
      }}
    >
      <span className={styles['palette-custom-swatch-text']}>{color.hex.toUpperCase()}</span>
      <span className={styles['palette-custom-swatch-hint']}>DRAG</span>
      <span className={styles['palette-custom-swatch-delete-wrap']}>
        <button
          type="button"
          className={styles['palette-custom-swatch-delete']}
          title={`Delete ${color.hex.toUpperCase()}`}
          aria-label={`Delete ${color.hex.toUpperCase()}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemoveColor(color.id);
          }}
        >
          <X size={10} strokeWidth={2.3} />
        </button>
      </span>
    </div>
  );
}

function ColorsSection({ selectedIds, onToggleSelect }) {
  const method = usePaletteStore(s => s.method);
  const colors = usePaletteStore(s => s.colors);
  const removeColor = usePaletteStore(s => s.removeColor);
  const addColor = usePaletteStore(s => s.addColor);
  const moveColorCustom = usePaletteStore(s => s.moveColorCustom);

  const isCustom = method === EXTRACT_METHOD.CUSTOM;
  const active = colors.filter(c => !c.hidden);
  const hidden = colors.filter(c => c.hidden);

  const handleDropColor = (fromId, toId) => {
    if (!fromId || !toId) return;
    moveColorCustom(fromId, toId);
  };

  const handleRemove = (id) => {
    removeColor(id);
  };

  return (
    <div className={controlStyles['bv-section']}>
      <div className={styles['palette-row-inline']}>
        <p className={controlStyles['bv-label']}>COLORS</p>
        {isCustom && (
          <button
            type="button"
            className={styles['palette-add-color-btn']}
            onClick={addColor}
            aria-label="Add Color"
            title="Add Color"
          >
            <Plus size={14} strokeWidth={2} />
          </button>
        )}
      </div>

      {!isCustom && (
        <>
          <div className={styles['palette-color-grid']}>
            {active.map(c => <ColorEntry key={c.id} color={c} />)}
          </div>
          {hidden.length > 0 && (
            <>
              <div className={styles['color-list-divider']}>NOT USED</div>
              <div className={`${styles['palette-color-grid']} ${styles['palette-color-grid--hidden']}`}>
                {hidden.map(c => <ColorEntry key={c.id} color={c} />)}
              </div>
            </>
          )}
        </>
      )}

      {isCustom && (
        <>
          <div className={styles['palette-color-grid']}>
            {active.map((c) => (
              <CustomColorSwatch
                key={c.id}
                color={c}
                selected={selectedIds.includes(c.id)}
                onSelect={onToggleSelect}
                onRemoveColor={handleRemove}
                onDropColor={handleDropColor}
              />
            ))}
          </div>

          {hidden.length > 0 && (
            <>
              <div className={styles['color-list-divider']}>NOT USED</div>
              <div className={`${styles['palette-color-grid']} ${styles['palette-color-grid--hidden']}`}>
                {hidden.map((c) => (
                  <CustomColorSwatch
                    key={c.id}
                    color={c}
                    selected={selectedIds.includes(c.id)}
                    onSelect={onToggleSelect}
                    onRemoveColor={handleRemove}
                    onDropColor={handleDropColor}
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function PaletteLibrarySection({ onOpenImport, onOpenExport }) {
  const method = usePaletteStore(s => s.method);
  const userPalettes = usePaletteStore(s => s.userPalettes);
  const builtinPalettes = usePaletteStore(s => s.builtinPalettes);
  const applyLibraryPaletteById = usePaletteStore(s => s.applyLibraryPaletteById);
  const removeUserPalette = usePaletteStore(s => s.removeUserPalette);

  if (method !== EXTRACT_METHOD.CUSTOM) return null;

  return (
    <div className={controlStyles['bv-section']}>
      <div className={controlStyles['bv-option-group']}>
        <button
          type="button"
          className={controlStyles['bv-option-btn']}
          onClick={onOpenImport}
        >
          IMPORT PALETTE
        </button>
        <button
          type="button"
          className={controlStyles['bv-option-btn']}
          onClick={onOpenExport}
        >
          EXPORT PALETTE
        </button>
      </div>

      <div className={styles['palette-library-list']}>
        {userPalettes.length > 0 && (
          <div className={styles['palette-library-group']}>
            <p className={styles['palette-library-group-title']}>IMPORTED</p>
            {userPalettes.map((entry) => (
              <div key={entry.id} className={styles['palette-library-card']}>
                <button
                  type="button"
                  className={styles['palette-library-item']}
                  onClick={() => applyLibraryPaletteById(entry.id)}
                  title={entry.name}
                >
                  <div className={styles['palette-library-head']}>
                    <span className={styles['palette-library-name']}>{entry.name}</span>
                    <span className={styles['palette-library-count']}>({entry.colors.length} {entry.colors.length === 1 ? 'color' : 'colors'})</span>
                  </div>
                  <div className={styles['palette-library-swatches']}>
                    {entry.colors.map((hex, index) => (
                      <span key={`${entry.id}-${index}`} style={{ backgroundColor: hex }} />
                    ))}
                  </div>
                </button>
                <button
                  type="button"
                  className={styles['palette-library-delete']}
                  onClick={() => removeUserPalette(entry.id)}
                  title={`Delete ${entry.name}`}
                  aria-label={`Delete ${entry.name}`}
                >
                  <X size={10} strokeWidth={2.3} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className={styles['palette-library-group']}>
          <p className={styles['palette-library-group-title']}>PRESETS</p>
          {builtinPalettes.map((entry) => (
            <div key={entry.id} className={styles['palette-library-card']}>
              <button
                type="button"
                className={styles['palette-library-item']}
                onClick={() => applyLibraryPaletteById(entry.id)}
                title={entry.name}
              >
                <div className={styles['palette-library-head']}>
                  <span className={styles['palette-library-name']}>{entry.name}</span>
                  <span className={styles['palette-library-count']}>({entry.colors.length} {entry.colors.length === 1 ? 'color' : 'colors'})</span>
                </div>
                <div className={styles['palette-library-swatches']}>
                  {entry.colors.map((hex, index) => (
                    <span key={`${entry.id}-${index}`} style={{ backgroundColor: hex }} />
                  ))}
                </div>
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function PalettePage() {
  const method = usePaletteStore(s => s.method);
  const colors = usePaletteStore(s => s.colors);
  const customPaletteName = usePaletteStore(s => s.customPaletteName);
  const setColor = usePaletteStore(s => s.setColor);
  const updateMultipleColors = usePaletteStore(s => s.updateMultipleColors);
  const setLastAppliedPalette = usePaletteStore(s => s.setLastAppliedPalette);
  const applyPaletteByHexes = usePaletteStore(s => s.applyPaletteByHexes);

  const [selectedIds, setSelectedIds] = useState([]);
  // Snapshot of hex at the moment each color was selected (stays frozen).
  const [originalHexSnapshot, setOriginalHexSnapshot] = useState({});
  const [shellHost, setShellHost] = useState(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Accordion state
  const [openSections, toggleSection] = useAccordion('dither-dot:open-sections-palette', {
    library: true,
  });

  const setRootNode = useCallback((node) => {
    if (!node) return;
    setShellHost(node.closest(`.${asideStyles['resizable-shell']}`) || null);
  }, []);

  useEffect(() => {
    if (method !== EXTRACT_METHOD.CUSTOM) return;
    const visibleHexes = colors.filter((c) => !c.hidden).map((c) => c.hex);
    setLastAppliedPalette(customPaletteName, visibleHexes);
  }, [method, customPaletteName, colors, setLastAppliedPalette]);

  const handleToggleSelect = useCallback((id, event) => {
    const isMultiModifier = event?.ctrlKey || event?.metaKey || event?.shiftKey;
    const colorEntry = colors.find(c => c.id === id);
    const currentHex = colorEntry?.hex || '#000000';

    if (isMultiModifier) {
      setSelectedIds(prev => {
        if (prev.includes(id)) {
          setOriginalHexSnapshot(snap => {
            const next = { ...snap };
            delete next[id];
            return next;
          });
          return prev.filter(x => x !== id);
        }
        setOriginalHexSnapshot(snap => ({ ...snap, [id]: currentHex }));
        return [...prev, id];
      });
    } else {
      setSelectedIds(prev => {
        if (prev.length === 1 && prev[0] === id) {
          setOriginalHexSnapshot({});
          return [];
        }
        setOriginalHexSnapshot({ [id]: currentHex });
        return [id];
      });
    }
  }, [colors]);

  const handleImportPalette = (importedHexes, importedName) => {
    applyPaletteByHexes(importedHexes, importedName, true);
  };

  useEffect(() => {
    if (selectedIds.length === 0) return;

    const handleOutsidePointerDown = (e) => {
      // Check if click is inside the editor panel
      if (e.target.closest?.(`.${editorStyles['palette-editor-panel']}`)) {
        return;
      }
      // Check if click is on a color swatch or add color button
      if (e.target.closest?.(`.${styles['palette-custom-swatch']}, .${styles['palette-color-chip']}, .${styles['palette-add-color-btn']}`)) {
        return;
      }
      // Check if click is inside modal or toast
      if (e.target.closest?.(`.${modalStyles['palette-modal-overlay']}`)) {
        return;
      }

      setSelectedIds([]);
      setOriginalHexSnapshot({});
    };

    window.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [selectedIds.length]);

  // live hex from store + frozen originalHex from snapshot
  const selectedColors = useMemo(() => {
    return colors
      .filter(c => selectedIds.includes(c.id))
      .map(c => ({
        id: c.id,
        hex: c.hex,
        originalHex: originalHexSnapshot[c.id] ?? c.hex,
      }));
  }, [colors, selectedIds, originalHexSnapshot]);

  return (
    <div ref={setRootNode}>
      <MacroSection title="PALETTE">
        <ColorCountSection />
        <PaletteTypeAndMethodSection />
      </MacroSection>

      <MacroSection title="COLORS">
        <ColorsSection
          selectedIds={selectedIds}
          onToggleSelect={handleToggleSelect}
        />
      </MacroSection>

      {method === EXTRACT_METHOD.CUSTOM && (
        <MacroSection
          title="LIBRARY"
          collapsible
          isOpen={openSections.library !== false}
          onToggle={() => toggleSection('library')}
        >
          <PaletteLibrarySection
            onOpenImport={() => setIsImportModalOpen(true)}
            onOpenExport={() => setIsExportModalOpen(true)}
          />
        </MacroSection>
      )}

      {method === EXTRACT_METHOD.CUSTOM && selectedColors.length > 0 && (
        <PaletteEditorPanel
          hostElement={shellHost}
          selectedColors={selectedColors}
          onUpdateSingleColor={setColor}
          onUpdateMultipleColors={updateMultipleColors}
          onResetSelection={() => setSelectedIds([])}
          onClose={() => setSelectedIds([])}
        />
      )}

      {isImportModalOpen && (
        <PaletteImportModal
          isOpen={isImportModalOpen}
          onClose={() => setIsImportModalOpen(false)}
          onImport={handleImportPalette}
        />
      )}

      {isExportModalOpen && (
        <PaletteExportModal
          isOpen={isExportModalOpen}
          onClose={() => setIsExportModalOpen(false)}
          colors={colors.filter((c) => !c.hidden).map((c) => c.hex)}
          defaultName={customPaletteName || 'palette'}
        />
      )}
    </div>
  );
}
