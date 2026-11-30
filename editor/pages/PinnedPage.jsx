import { Pin } from 'lucide-react';
import MacroSection from '../components/ui/MacroSection';
import SliderBundle from '../components/ui/SliderBundle';
import usePinnedStore from '../stores/ui/pinnedStore';
import useParamsStore, {
  COLOR_CONTROLS,
  NOISE_CONTROLS,
  BLUR_CONTROLS,
} from '../stores/data/paramsStore';
import useDitherStore, {
  DITHER_CONTROLS,
  DITHER_METHOD,
} from '../stores/engine/ditherStore';
import usePaletteStore from '../stores/data/paletteStore';
import useAccordion from '../hooks/useAccordion';
import useResizeControls from '../hooks/useResizeControls';
import useExportUpscale from '../hooks/useExportUpscale';
import { PIN_ID } from '../constants/pinnedRegistry';
import ControlSection, { ControlLabel, ControlRow } from '../components/ui/ControlSection';
import { capitalize, formatParamLabel } from '../utils/paramFormat';

const KNOWN_PIN_IDS = new Set(Object.values(PIN_ID));
const EMPTY_PINS = [];

const isParamModified = (state, entries) => entries.some(([key, cfg]) => {
  const val = Number(state[key]);
  return !Number.isNaN(val) && Math.abs(val - Number(cfg.default)) > 1e-5;
});

/** A paramsStore slider bound exactly like ParamSlider on the Adjustments page. */
function PinnedParamSlider({ controlKey, config, pinCategory, label, disabled = false }) {
  const value = useParamsStore((s) => s[controlKey]);
  const setter = useParamsStore((s) => s['set' + capitalize(controlKey)]);
  return (
    <SliderBundle
      label={label}
      min={config.min}
      max={config.max}
      step={config.step}
      defaultValue={config.default}
      value={value}
      onChange={setter}
      tooltip={config.description}
      disabled={disabled}
      pinId={`adjustments:${pinCategory}:${controlKey}`}
      isPinnedPage
    />
  );
}

export default function PinnedPage() {
  // Only ids that still map to a control are rendered or counted.
  const storedPinnedIds = usePinnedStore((s) => s.pinnedIds) || EMPTY_PINS;
  const pinnedIds = storedPinnedIds.filter((id) => KNOWN_PIN_IDS.has(id));

  const [openSections, toggleSection] = useAccordion('dither-dot:open-sections-pinned', {
    colors: true,
    noise: true,
    blur: true,
    aspectRatio: true,
    cropping: true,
    resize: true,
    palette: true,
    dither: true,
    export: true,
  });

  // Params store (Colors, Noise, Blur)
  const noiseEnabled = useParamsStore((s) => s.noiseEnabled);
  const blurEnabled = useParamsStore((s) => s.blurEnabled);
  const resetParamKeys = useParamsStore((s) => s.resetKeys);

  // Dither store
  const ditherEnabled = useDitherStore((s) => s.enabled);
  const ditherMethod = useDitherStore((s) => s.method);
  const ditherAmount = useDitherStore((s) => s.amount);
  const ditherMatrixScale = useDitherStore((s) => s.matrixScale);
  const ditherSeed = useDitherStore((s) => s.seed);
  const setDitherAmount = useDitherStore((s) => s.setAmount);
  const setDitherMatrixScale = useDitherStore((s) => s.setMatrixScale);
  const setDitherSeed = useDitherStore((s) => s.setSeed);

  // Palette store
  const paletteColorCount = usePaletteStore((s) => s.colorCount);
  const setPaletteColorCount = usePaletteStore((s) => s.setColorCount);

  // Size store: same derived bounds and guarded actions as the Resizing page
  const {
    hasSize,
    crop,
    ratioLocked,
    aspectOffset,
    isFreeAspect,
    isTopBottomDisabled,
    isLeftRightDisabled,
    cropMax,
    croppedWidth,
    croppedHeight,
    currentCroppedW,
    currentCroppedH,
    currentScale,
    maxSliderWidth,
    maxSliderHeight,
    setCustomWidth,
    setCustomHeight,
    setScale,
    setCropTop,
    setCropBottom,
    setCropLeft,
    setCropRight,
    setAspectOffset,
  } = useResizeControls();

  // Export upscale: same max, shown value and clamping as the Export page
  const exportUpscale = useExportUpscale();

  // Check section memberships
  const pinnedColors = Object.entries(COLOR_CONTROLS).filter(([key]) =>
    pinnedIds.includes(`adjustments:colors:${key}`)
  );
  const pinnedNoise = Object.entries(NOISE_CONTROLS).filter(([key]) =>
    pinnedIds.includes(`adjustments:noise:${key}`)
  );
  const pinnedBlur = Object.entries(BLUR_CONTROLS).filter(([key]) =>
    pinnedIds.includes(`adjustments:blur:${key}`)
  );

  const hasAspectOffset = pinnedIds.includes(PIN_ID.ASPECT_OFFSET);

  const hasCropTop = pinnedIds.includes(PIN_ID.CROP_TOP);
  const hasCropBottom = pinnedIds.includes(PIN_ID.CROP_BOTTOM);
  const hasCropLeft = pinnedIds.includes(PIN_ID.CROP_LEFT);
  const hasCropRight = pinnedIds.includes(PIN_ID.CROP_RIGHT);
  const hasCropping = hasCropTop || hasCropBottom || hasCropLeft || hasCropRight;

  const hasResizeScale = pinnedIds.includes(PIN_ID.RESIZE_SCALE);
  const hasResizeWidth = pinnedIds.includes(PIN_ID.RESIZE_WIDTH);
  const hasResizeHeight = pinnedIds.includes(PIN_ID.RESIZE_HEIGHT);
  const hasResize = hasResizeScale || hasResizeWidth || hasResizeHeight;

  const hasPaletteColorCount = pinnedIds.includes(PIN_ID.PALETTE_COLOR_COUNT);

  const hasDitherAmount = pinnedIds.includes(PIN_ID.DITHER_AMOUNT);
  const hasDitherMatrixScale = pinnedIds.includes(PIN_ID.DITHER_MATRIX_SCALE);
  const hasDitherSeed = pinnedIds.includes(PIN_ID.DITHER_SEED);
  const hasDither = hasDitherAmount || hasDitherMatrixScale || hasDitherSeed;

  const hasExportUpscale = pinnedIds.includes(PIN_ID.EXPORT_UPSCALE);

  // Modified & Reset handlers per macro section (only for pinned controls)
  const isColorsModified = useParamsStore((s) => isParamModified(s, pinnedColors));
  const handleResetColors = () => {
    resetParamKeys(pinnedColors.map(([key]) => key));
  };

  const isNoiseModified = useParamsStore((s) => isParamModified(s, pinnedNoise));
  const handleResetNoise = () => {
    resetParamKeys(pinnedNoise.map(([key]) => key));
  };

  const isBlurModified = useParamsStore((s) => isParamModified(s, pinnedBlur));
  const handleResetBlur = () => {
    resetParamKeys(pinnedBlur.map(([key]) => key));
  };

  const isAspectModified = hasAspectOffset && Math.abs((aspectOffset ?? 0.5) - 0.5) > 1e-4;
  const handleResetAspect = () => {
    setAspectOffset(0.5);
  };

  const isCroppingModified = Boolean(
    (hasCropTop && (crop.top || 0) !== 0) ||
    (hasCropBottom && (crop.bottom || 0) !== 0) ||
    (hasCropLeft && (crop.left || 0) !== 0) ||
    (hasCropRight && (crop.right || 0) !== 0)
  );
  const handleResetCropping = () => {
    if (hasCropTop && crop.top !== 0) setCropTop(0);
    if (hasCropBottom && crop.bottom !== 0) setCropBottom(0);
    if (hasCropLeft && crop.left !== 0) setCropLeft(0);
    if (hasCropRight && crop.right !== 0) setCropRight(0);
  };

  const isResizeModified = Boolean(
    (hasResizeScale && ratioLocked && Math.abs(currentScale - 1.0) > 1e-3) ||
    (hasResizeWidth && !ratioLocked && currentCroppedW !== croppedWidth) ||
    (hasResizeHeight && !ratioLocked && currentCroppedH !== croppedHeight)
  );
  const handleResetResize = () => {
    if (ratioLocked) {
      setScale(1.0);
    } else {
      if (hasResizeWidth) setCustomWidth(croppedWidth);
      if (hasResizeHeight) setCustomHeight(croppedHeight);
    }
  };

  const isPaletteModified = hasPaletteColorCount && paletteColorCount !== 8;
  const handleResetPalette = () => {
    setPaletteColorCount(8);
  };

  const isDitherModified = Boolean(
    (hasDitherAmount && Math.abs(ditherAmount - (DITHER_CONTROLS.amount.default ?? 1)) > 1e-4) ||
    (hasDitherMatrixScale && ditherMatrixScale !== (DITHER_CONTROLS.matrixScale.default ?? 1)) ||
    (hasDitherSeed && ditherSeed !== (DITHER_CONTROLS.seed.default ?? 0))
  );
  const handleResetDither = () => {
    if (hasDitherAmount) setDitherAmount(DITHER_CONTROLS.amount.default ?? 1);
    if (hasDitherMatrixScale) setDitherMatrixScale(DITHER_CONTROLS.matrixScale.default ?? 1);
    if (hasDitherSeed) setDitherSeed(DITHER_CONTROLS.seed.default ?? 0);
  };

  const isExportModified = hasExportUpscale && !exportUpscale.disabled && exportUpscale.value !== 1;
  const handleResetExport = () => {
    exportUpscale.onChange(1);
  };

  return (
    <div>
      <MacroSection title="PINNED">
        <ControlSection>
          {pinnedIds.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-5) var(--space-3) var(--space-5)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <Pin size={36} strokeWidth={1.3} style={{ opacity: 0.35, marginBottom: '1.35rem' }} />
              <ControlLabel>
                NO PINNED SLIDERS
              </ControlLabel>
              <p
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-text-muted)',
                  textAlign: 'center',
                  margin: '0 auto',
                  maxWidth: '220px',
                  lineHeight: 1.45,
                  letterSpacing: '0.04em',
                }}
              >
                SELECT ANY SLIDER AND CLICK THE PIN BUTTON TO ADD IT HERE
              </p>
            </div>
          ) : (
            <ControlRow>
              <ControlLabel>ACTIVE CONTROLS</ControlLabel>
              <span style={{ fontSize: 'var(--text-sm)', letterSpacing: '0.04em' }}>
                {pinnedIds.length} {pinnedIds.length === 1 ? 'SLIDER' : 'SLIDERS'}
              </span>
            </ControlRow>
          )}
        </ControlSection>
      </MacroSection>

      {/* COLORS */}
      {pinnedColors.length > 0 && (
        <MacroSection
          title="COLORS"
          collapsible
          isOpen={openSections.colors !== false}
          onToggle={() => toggleSection('colors')}
          isModified={isColorsModified}
          onReset={handleResetColors}
        >
          <ControlSection>
            {pinnedColors.map(([key, cfg]) => (
              <PinnedParamSlider
                key={key}
                controlKey={key}
                config={cfg}
                pinCategory="colors"
                label={key.toUpperCase()}
              />
            ))}
          </ControlSection>
        </MacroSection>
      )}

      {/* NOISE */}
      {pinnedNoise.length > 0 && (
        <MacroSection
          title="NOISE"
          collapsible
          isOpen={openSections.noise !== false}
          onToggle={() => toggleSection('noise')}
          isModified={isNoiseModified}
          onReset={handleResetNoise}
        >
          <ControlSection>
            {pinnedNoise.map(([key, cfg]) => (
              <PinnedParamSlider
                key={key}
                controlKey={key}
                config={cfg}
                pinCategory="noise"
                label={formatParamLabel(key, 'noise')}
                disabled={!noiseEnabled}
              />
            ))}
          </ControlSection>
        </MacroSection>
      )}

      {/* BLUR */}
      {pinnedBlur.length > 0 && (
        <MacroSection
          title="BLUR"
          collapsible
          isOpen={openSections.blur !== false}
          onToggle={() => toggleSection('blur')}
          isModified={isBlurModified}
          onReset={handleResetBlur}
        >
          <ControlSection>
            {pinnedBlur.map(([key, cfg]) => (
              <PinnedParamSlider
                key={key}
                controlKey={key}
                config={cfg}
                pinCategory="blur"
                label={formatParamLabel(key)}
                disabled={!blurEnabled}
              />
            ))}
          </ControlSection>
        </MacroSection>
      )}

      {/* ASPECT RATIO */}
      {hasAspectOffset && (
        <MacroSection
          title="ASPECT RATIO"
          collapsible
          isOpen={openSections.aspectRatio !== false}
          onToggle={() => toggleSection('aspectRatio')}
          isModified={isAspectModified}
          onReset={handleResetAspect}
        >
          <ControlSection>
            <SliderBundle
              label="POSITION"
              min={0}
              max={1}
              step={0.01}
              defaultValue={0.5}
              value={aspectOffset}
              onChange={setAspectOffset}
              disabled={!hasSize || isFreeAspect}
              pinId={PIN_ID.ASPECT_OFFSET}
              isPinnedPage
            />
          </ControlSection>
        </MacroSection>
      )}

      {/* CROPPING */}
      {hasCropping && (
        <MacroSection
          title="CROPPING"
          collapsible
          isOpen={openSections.cropping !== false}
          onToggle={() => toggleSection('cropping')}
          isModified={isCroppingModified}
          onReset={handleResetCropping}
        >
          <ControlSection>
            {hasCropTop && (
              <SliderBundle
                min={0}
                max={cropMax.top}
                defaultValue={0}
                step={1}
                label="TOP"
                value={crop.top}
                onChange={setCropTop}
                disabled={!hasSize || isTopBottomDisabled}
                pinId={PIN_ID.CROP_TOP}
                isPinnedPage
              />
            )}
            {hasCropBottom && (
              <SliderBundle
                min={0}
                max={cropMax.bottom}
                defaultValue={0}
                step={1}
                label="BOTTOM"
                value={crop.bottom}
                onChange={setCropBottom}
                disabled={!hasSize || isTopBottomDisabled}
                pinId={PIN_ID.CROP_BOTTOM}
                isPinnedPage
              />
            )}
            {hasCropLeft && (
              <SliderBundle
                min={0}
                max={cropMax.left}
                defaultValue={0}
                step={1}
                label="LEFT"
                value={crop.left}
                onChange={setCropLeft}
                disabled={!hasSize || isLeftRightDisabled}
                pinId={PIN_ID.CROP_LEFT}
                isPinnedPage
              />
            )}
            {hasCropRight && (
              <SliderBundle
                min={0}
                max={cropMax.right}
                defaultValue={0}
                step={1}
                label="RIGHT"
                value={crop.right}
                onChange={setCropRight}
                disabled={!hasSize || isLeftRightDisabled}
                pinId={PIN_ID.CROP_RIGHT}
                isPinnedPage
              />
            )}
          </ControlSection>
        </MacroSection>
      )}

      {/* RESIZE */}
      {hasResize && (
        <MacroSection
          title="RESIZE"
          collapsible
          isOpen={openSections.resize !== false}
          onToggle={() => toggleSection('resize')}
          isModified={isResizeModified}
          onReset={handleResetResize}
        >
          <ControlSection>
            {hasResizeScale && (
              <SliderBundle
                min={0}
                max={1.0}
                defaultValue={1.0}
                step={0.01}
                label="SCALE"
                value={currentScale}
                onChange={setScale}
                disabled={!hasSize || !ratioLocked}
                pinId={PIN_ID.RESIZE_SCALE}
                isPinnedPage
              />
            )}
            {hasResizeWidth && (
              <SliderBundle
                min={1}
                max={maxSliderWidth}
                defaultValue={croppedWidth}
                step={1}
                label="WIDTH"
                value={currentCroppedW}
                onChange={setCustomWidth}
                disabled={!hasSize || ratioLocked}
                pinId={PIN_ID.RESIZE_WIDTH}
                isPinnedPage
              />
            )}
            {hasResizeHeight && (
              <SliderBundle
                min={1}
                max={maxSliderHeight}
                defaultValue={croppedHeight}
                step={1}
                label="HEIGHT"
                value={currentCroppedH}
                onChange={setCustomHeight}
                disabled={!hasSize || ratioLocked}
                pinId={PIN_ID.RESIZE_HEIGHT}
                isPinnedPage
              />
            )}
          </ControlSection>
        </MacroSection>
      )}

      {/* PALETTE */}
      {hasPaletteColorCount && (
        <MacroSection
          title="PALETTE"
          collapsible
          isOpen={openSections.palette !== false}
          onToggle={() => toggleSection('palette')}
          isModified={isPaletteModified}
          onReset={handleResetPalette}
        >
          <ControlSection>
            <SliderBundle
              label="COLORS"
              min={2}
              max={64}
              step={1}
              defaultValue={8}
              value={paletteColorCount}
              onChange={setPaletteColorCount}
              pinId={PIN_ID.PALETTE_COLOR_COUNT}
              isPinnedPage
            />
          </ControlSection>
        </MacroSection>
      )}

      {/* DITHER */}
      {hasDither && (
        <MacroSection
          title="DITHER"
          collapsible
          isOpen={openSections.dither !== false}
          onToggle={() => toggleSection('dither')}
          isModified={isDitherModified}
          onReset={handleResetDither}
        >
          <ControlSection>
            {hasDitherAmount && (
              <SliderBundle
                label="DITHER AMOUNT"
                min={DITHER_CONTROLS.amount.min}
                max={DITHER_CONTROLS.amount.max}
                step={DITHER_CONTROLS.amount.step}
                defaultValue={DITHER_CONTROLS.amount.default}
                value={ditherAmount}
                onChange={setDitherAmount}
                tooltip={DITHER_CONTROLS.amount.description}
                disabled={!ditherEnabled || ditherMethod === DITHER_METHOD.ONLY_PALETTE}
                pinId={PIN_ID.DITHER_AMOUNT}
                isPinnedPage
              />
            )}
            {hasDitherMatrixScale && (
              <SliderBundle
                label="MATRIX SCALE"
                min={DITHER_CONTROLS.matrixScale.min}
                max={DITHER_CONTROLS.matrixScale.max}
                step={DITHER_CONTROLS.matrixScale.step}
                defaultValue={DITHER_CONTROLS.matrixScale.default}
                value={ditherMatrixScale}
                onChange={setDitherMatrixScale}
                tooltip={DITHER_CONTROLS.matrixScale.description}
                disabled={!ditherEnabled || ditherMethod !== DITHER_METHOD.ORDERED_BAYER}
                pinId={PIN_ID.DITHER_MATRIX_SCALE}
                isPinnedPage
              />
            )}
            {hasDitherSeed && (
              <SliderBundle
                label="SEED"
                min={DITHER_CONTROLS.seed.min}
                max={DITHER_CONTROLS.seed.max}
                step={DITHER_CONTROLS.seed.step}
                defaultValue={DITHER_CONTROLS.seed.default}
                value={ditherSeed}
                onChange={setDitherSeed}
                tooltip={DITHER_CONTROLS.seed.description}
                disabled={!ditherEnabled || ditherMethod !== DITHER_METHOD.RANDOM}
                pinId={PIN_ID.DITHER_SEED}
                isPinnedPage
              />
            )}
          </ControlSection>
        </MacroSection>
      )}

      {/* EXPORT */}
      {hasExportUpscale && (
        <MacroSection
          title="EXPORT"
          collapsible
          isOpen={openSections.export !== false}
          onToggle={() => toggleSection('export')}
          isModified={isExportModified}
          onReset={handleResetExport}
        >
          <ControlSection>
            <SliderBundle
              label="UPSCALE"
              min={1}
              max={exportUpscale.max}
              step={1}
              defaultValue={1}
              value={exportUpscale.value}
              onChange={exportUpscale.onChange}
              disabled={exportUpscale.disabled}
              pinId={PIN_ID.EXPORT_UPSCALE}
              isPinnedPage
            />
          </ControlSection>
        </MacroSection>
      )}
    </div>
  );
}
