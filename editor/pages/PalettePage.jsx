import { useCallback, useEffect, useMemo, useState } from 'react';
import { X, Plus, Upload, Download } from 'lucide-react';
import usePaletteStore, { EXTRACT_METHOD, MIN_PALETTE_COLORS, SAMPLE_FRAME_MODE } from '../stores/data/paletteStore';
import useGifStore from '../stores/media/gifStore';
import { getHexTextStyle } from '../utils/colorConversions';
import ToggleGroup from '../components/ui/ToggleGroup';
import MacroSection from '../components/ui/MacroSection';
import ControlSection, { ControlLabel, ControlRow } from '../components/ui/ControlSection';
import PaletteImportModal from '../components/palette/PaletteImportModal';
import PaletteExportModal from '../components/palette/PaletteExportModal';
import PaletteEditorPanel from '../components/palette/PaletteEditorPanel';
import { PaletteSlider } from '../components/controls/PinnableSliders';
import { PIN_ID } from '../constants/pinnedRegistry';
import useAccordion from '../hooks/useAccordion';
import styles from './PalettePage.module.css';
import editorStyles from '../components/palette/PaletteEditorPanel.module.css';
import modalStyles from '../components/ui/Modal.module.css';
import asideStyles from '../components/layout/Aside.module.css';

/* ---------------------------------- */
/* PALETTE SIZE                        */
/* ---------------------------------- */

const COLOR_COUNT_PRESETS = [2, 4, 8, 16];
const COLOR_COUNT_OPTIONS = [
  ...COLOR_COUNT_PRESETS.map((n) => ({ value: n, label: String(n) })),
  { value: 'free', label: 'FREE' },
];

function ColorCountSection() {
  const colorCount = usePaletteStore((s) => s.colorCount);
  const setColorCount = usePaletteStore((s) => s.setColorCount);
  // FREE stays selected once picked, even if the slider lands on a preset value.
  const [freeMode, setFreeMode] = useState(false);
  const selected = freeMode || !COLOR_COUNT_PRESETS.includes(colorCount) ? 'free' : colorCount;

  const handlePreset = (value) => {
    if (value === 'free') {
      setFreeMode(true);
      return;
    }
    setFreeMode(false);
    setColorCount(value);
  };

  return (
    <ControlSection label="PALETTE SIZE">
      <ToggleGroup
        options={COLOR_COUNT_OPTIONS}
        value={selected}
        onChange={handlePreset}
        ariaLabel="Palette size preset"
        className={styles['count-presets']}
      />
      <PaletteSlider pinId={PIN_ID.PALETTE_COLOR_COUNT} />
    </ControlSection>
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

const SAMPLE_FRAME_OPTIONS = [
  { value: SAMPLE_FRAME_MODE.CURRENT, label: 'CURRENT FRAME' },
  { value: SAMPLE_FRAME_MODE.SELECTED, label: 'SELECTED FRAMES' },
];

function PaletteTypeAndMethodSection() {
  const method = usePaletteStore(s => s.method);
  const setMethod = usePaletteStore(s => s.setMethod);
  const sampleFrameMode = usePaletteStore(s => s.sampleFrameMode) || SAMPLE_FRAME_MODE.CURRENT;
  const setSampleFrameMode = usePaletteStore(s => s.setSampleFrameMode);
  const isCustom = method === EXTRACT_METHOD.CUSTOM;

  const framesCount = useGifStore(s => s.frames.length);
  const selectedCount = useGifStore(s => s.selectedFrameIndices?.length || 0);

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
      <ControlSection>
        <ControlRow>
          <ControlLabel>TYPE</ControlLabel>
          <ToggleGroup
            options={PALETTE_TYPE_OPTIONS}
            value={isCustom ? 'custom' : 'generated'}
            onChange={handleSelectType}
            ariaLabel="Palette type"
          />
        </ControlRow>
      </ControlSection>

      {!isCustom && (
        <>
          <ControlSection label="METHOD">
            <ToggleGroup
              options={GENERATED_METHODS}
              value={method}
              onChange={setMethod}
              ariaLabel="Palette generation method"
            />
          </ControlSection>

          <ControlSection>
            <ControlRow>
              <ControlLabel>SAMPLE FRAME</ControlLabel>
              {sampleFrameMode === SAMPLE_FRAME_MODE.SELECTED && framesCount > 1 && (
                <span style={{ fontSize: 'var(--text-xs)', opacity: 0.65, letterSpacing: '0.04em' }}>
                  {selectedCount > 0 ? `${selectedCount} SELECTED` : 'ALL FRAMES'}
                </span>
              )}
            </ControlRow>
            <ToggleGroup
              options={SAMPLE_FRAME_OPTIONS}
              value={sampleFrameMode}
              onChange={setSampleFrameMode}
              ariaLabel="Palette sample frame mode"
            />
          </ControlSection>
        </>
      )}
    </>
  );
}

function ColorEntry({ color }) {
  return (
    <div
      className={`${styles.chip}${color.hidden ? ` ${styles['chip-hidden']}` : ''}`}
      style={getHexTextStyle(color.hex)}
      title={color.hidden ? `${color.hex} (hidden)` : color.hex}
    >
      {color.hex.toUpperCase()}
    </div>
  );
}

function CustomColorSwatch({ color, selected, onSelect, onRemoveColor, onDropColor, canRemove = true }) {
  return (
    <div
      role="button"
      tabIndex={0}
      className={`${styles.swatch}${selected ? ` ${styles['swatch-selected']}` : ''}${color.hidden ? ` ${styles['swatch-hidden']}` : ''}`}
      style={getHexTextStyle(color.hex)}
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
      <span className={styles['swatch-text']}>{color.hex.toUpperCase()}</span>
      <span className={styles['delete-wrap']}>
        <button
          type="button"
          className={styles['swatch-delete']}
          title={canRemove ? `Delete ${color.hex.toUpperCase()}` : `A palette needs at least ${MIN_PALETTE_COLORS} colors`}
          aria-label={`Delete ${color.hex.toUpperCase()}`}
          disabled={!canRemove}
          style={canRemove ? undefined : { opacity: 0.35, cursor: 'not-allowed' }}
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
  const canRemoveActive = active.length > MIN_PALETTE_COLORS;

  return (
    <ControlSection>
      <div className={styles['row-inline']}>
        <ControlLabel>COLORS</ControlLabel>
        {isCustom && (
          <button
            type="button"
            className={styles['add-btn']}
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
          <div className={styles['color-grid']}>
            {active.map(c => <ColorEntry key={c.id} color={c} />)}
          </div>
          {hidden.length > 0 && (
            <>
              <div className={styles.divider}>NOT USED</div>
              <div className={`${styles['color-grid']} ${styles['grid-hidden']}`}>
                {hidden.map(c => <ColorEntry key={c.id} color={c} />)}
              </div>
            </>
          )}
        </>
      )}

      {isCustom && (
        <>
          <div className={styles['color-grid']}>
            {active.map((c) => (
              <CustomColorSwatch
                key={c.id}
                color={c}
                selected={selectedIds.includes(c.id)}
                onSelect={onToggleSelect}
                onRemoveColor={handleRemove}
                onDropColor={handleDropColor}
                canRemove={canRemoveActive}
              />
            ))}
          </div>

          {hidden.length > 0 && (
            <>
              <div className={styles.divider}>NOT USED</div>
              <div className={`${styles['color-grid']} ${styles['grid-hidden']}`}>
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
    </ControlSection>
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
    <ControlSection>
      <div className={styles['library-list']}>
        {userPalettes.length > 0 && (
          <div className={styles['library-group']}>
            <p className={styles['group-title']}>IMPORTED</p>
            {userPalettes.map((entry) => (
              <div key={entry.id} className={styles['library-card']}>
                <button
                  type="button"
                  className={styles['library-item']}
                  onClick={() => applyLibraryPaletteById(entry.id)}
                  title={entry.name}
                >
                  <div className={styles['library-head']}>
                    <span className={styles['library-name']}>{entry.name}</span>
                    <span className={styles['library-count']}>{entry.colors.length} {entry.colors.length === 1 ? 'color' : 'colors'}</span>
                  </div>
                  <div className={styles['library-swatches']}>
                    {entry.colors.map((hex, index) => (
                      <span key={`${entry.id}-${index}`} style={{ backgroundColor: hex }} />
                    ))}
                  </div>
                </button>
                <button
                  type="button"
                  className={styles['library-delete']}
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

        <div className={styles['library-group']}>
          <div className={styles['row-inline']}>
            <p className={styles['group-title']}>PRESETS</p>
            <div className={styles['icon-actions']}>
              <button
                type="button"
                className={styles['add-btn']}
                onClick={onOpenImport}
                aria-label="Import Palette"
                title="Import Palette"
              >
                <Upload size={14} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={styles['add-btn']}
                onClick={onOpenExport}
                aria-label="Export Palette"
                title="Export Palette"
              >
                <Download size={14} strokeWidth={1.75} />
              </button>
            </div>
          </div>
          {builtinPalettes.map((entry) => (
            <div key={entry.id} className={styles['library-card']}>
              <button
                type="button"
                className={styles['library-item']}
                onClick={() => applyLibraryPaletteById(entry.id)}
                title={entry.name}
              >
                <div className={styles['library-head']}>
                  <span className={styles['library-name']}>{entry.name}</span>
                  <span className={styles['library-count']}>{entry.colors.length} {entry.colors.length === 1 ? 'color' : 'colors'}</span>
                </div>
                <div className={styles['library-swatches']}>
                  {entry.colors.map((hex, index) => (
                    <span key={`${entry.id}-${index}`} style={{ backgroundColor: hex }} />
                  ))}
                </div>
              </button>
            </div>
          ))}
        </div>
      </div>
    </ControlSection>
  );
}

export default function PalettePage() {
  const method = usePaletteStore(s => s.method);
  const colors = usePaletteStore(s => s.colors);
  const customPaletteName = usePaletteStore(s => s.customPaletteName);
  const setColor = usePaletteStore(s => s.setColor);
  const updateMultipleColors = usePaletteStore(s => s.updateMultipleColors);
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
    setShellHost(node.closest(`.${asideStyles.shell}`) || null);
  }, []);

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
      if (e.target.closest?.(`.${editorStyles.panel}`)) {
        return;
      }
      // Check if click is on a color swatch or add color button
      if (e.target.closest?.(`.${styles.swatch}, .${styles.chip}, .${styles['add-btn']}`)) {
        return;
      }
      // Check if click is inside modal or toast
      if (e.target.closest?.(`.${modalStyles.overlay}`)) {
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
