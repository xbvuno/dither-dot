import { useShallow } from 'zustand/react/shallow';
import useParamsStore, {
  COLOR_CONTROLS,
  NOISE_CONTROLS,
  BLUR_CONTROLS,
} from '../../stores/data/paramsStore';
import useDitherStore, { DITHER_CONTROLS, DITHER_METHOD } from '../../stores/engine/ditherStore';
import usePaletteStore, { MIN_PALETTE_COLORS, MAX_PALETTE_COLORS } from '../../stores/data/paletteStore';
import useResizeControls from '../../hooks/useResizeControls';
import useExportUpscale from '../../hooks/useExportUpscale';
import { PIN_ID } from '../../constants/pinnedRegistry';
import { capitalize, formatParamLabel } from '../../utils/paramFormat';

/*
 * The single definition of every pinnable slider: label, bounds, default,
 * value, setter and disabled state, computed from a section context.
 * The slider components (source pages and Pinned page alike) and the Pinned
 * page's modified/reset state are all derived from these bindings.
 *
 * A binding is `{ bind(ctx) => SliderBundle props, isTracked?(ctx) }`.
 * `isTracked` says whether the control counts toward its section's
 * modified/reset state (default: always).
 */

/* ---------------------------------- */
/* ADJUSTMENTS (paramsStore)          */
/* ---------------------------------- */

const PARAM_CATEGORIES = {
  colors: { controls: COLOR_CONTROLS, label: (key) => key.toUpperCase(), enabledKey: null },
  noise: { controls: NOISE_CONTROLS, label: (key) => formatParamLabel(key, 'noise'), enabledKey: 'noiseEnabled' },
  blur: { controls: BLUR_CONTROLS, label: (key) => formatParamLabel(key), enabledKey: 'blurEnabled' },
};

export const paramPinId = (category, key) => `adjustments:${category}:${key}`;

/** Pin ids of a paramsStore category, in the store's control order. */
export const paramPinIds = (category) =>
  Object.keys(PARAM_CATEGORIES[category].controls).map((key) => paramPinId(category, key));

const PARAM_BY_PIN_ID = {};
for (const [category, def] of Object.entries(PARAM_CATEGORIES)) {
  for (const [key, config] of Object.entries(def.controls)) {
    PARAM_BY_PIN_ID[paramPinId(category, key)] = { category, key, config, def };
  }
}

const setterName = (key) => 'set' + capitalize(key);

/** paramsStore values, setters and enabled flags for the given pin ids (shallow-compared). */
function useParamsContext(pinIds) {
  return useParamsStore(useShallow((s) => {
    const ctx = { noiseEnabled: s.noiseEnabled, blurEnabled: s.blurEnabled };
    for (const pinId of pinIds) {
      const param = PARAM_BY_PIN_ID[pinId];
      if (!param) continue;
      ctx[param.key] = s[param.key];
      ctx[setterName(param.key)] = s[setterName(param.key)];
    }
    return ctx;
  }));
}

function bindParam(pinId, ctx) {
  const { key, config, def } = PARAM_BY_PIN_ID[pinId];
  return {
    label: def.label(key),
    min: config.min,
    max: config.max,
    step: config.step,
    defaultValue: config.default,
    value: ctx[key],
    onChange: ctx[setterName(key)],
    tooltip: config.description,
    disabled: def.enabledKey ? !ctx[def.enabledKey] : false,
  };
}

/* ---------------------------------- */
/* DITHER / PALETTE contexts          */
/* ---------------------------------- */

function useDitherContext() {
  return useDitherStore(useShallow((s) => ({
    enabled: s.enabled,
    method: s.method,
    amount: s.amount,
    matrixScale: s.matrixScale,
    seed: s.seed,
    setAmount: s.setAmount,
    setMatrixScale: s.setMatrixScale,
    setSeed: s.setSeed,
  })));
}

function usePaletteContext() {
  return usePaletteStore(useShallow((s) => ({
    colorCount: s.colorCount,
    setColorCount: s.setColorCount,
  })));
}

const ditherBinding = (label, field, setter, isDisabled) => ({
  bind: (c) => ({
    label,
    min: DITHER_CONTROLS[field].min,
    max: DITHER_CONTROLS[field].max,
    step: DITHER_CONTROLS[field].step,
    defaultValue: DITHER_CONTROLS[field].default,
    value: c[field],
    onChange: c[setter],
    tooltip: DITHER_CONTROLS[field].description,
    disabled: isDisabled(c),
  }),
});

const cropBinding = (label, side, setter, disabledFlag) => ({
  bind: (r) => ({
    label,
    min: 0,
    max: r.cropMax[side],
    step: 1,
    defaultValue: 0,
    value: r.crop[side],
    onChange: r[setter],
    disabled: !r.hasSize || r[disabledFlag],
  }),
});

/* ---------------------------------- */
/* BINDINGS                           */
/* ---------------------------------- */

const SLIDER_BINDINGS = {
  // Dither
  [PIN_ID.DITHER_AMOUNT]: ditherBinding('DITHER AMOUNT', 'amount', 'setAmount',
    (c) => !c.enabled || c.method === DITHER_METHOD.ONLY_PALETTE),
  [PIN_ID.DITHER_MATRIX_SCALE]: ditherBinding('MATRIX SCALE', 'matrixScale', 'setMatrixScale',
    (c) => !c.enabled || c.method !== DITHER_METHOD.ORDERED_BAYER),
  [PIN_ID.DITHER_SEED]: ditherBinding('SEED', 'seed', 'setSeed',
    (c) => !c.enabled || c.method !== DITHER_METHOD.RANDOM),

  // Palette
  [PIN_ID.PALETTE_COLOR_COUNT]: {
    bind: (p) => ({
      label: 'COLORS',
      min: MIN_PALETTE_COLORS,
      max: MAX_PALETTE_COLORS,
      step: 1,
      defaultValue: 8,
      value: p.colorCount,
      onChange: p.setColorCount,
    }),
  },

  // Resizing - Aspect ratio
  [PIN_ID.ASPECT_OFFSET]: {
    bind: (r) => ({
      label: 'POSITION',
      min: 0,
      max: 1,
      step: 0.01,
      defaultValue: 0.5,
      value: r.aspectOffset,
      onChange: r.setAspectOffset,
      disabled: !r.hasSize || r.isFreeAspect,
    }),
  },

  // Resizing - Cropping
  [PIN_ID.CROP_TOP]: cropBinding('TOP', 'top', 'setCropTop', 'isTopBottomDisabled'),
  [PIN_ID.CROP_BOTTOM]: cropBinding('BOTTOM', 'bottom', 'setCropBottom', 'isTopBottomDisabled'),
  [PIN_ID.CROP_LEFT]: cropBinding('LEFT', 'left', 'setCropLeft', 'isLeftRightDisabled'),
  [PIN_ID.CROP_RIGHT]: cropBinding('RIGHT', 'right', 'setCropRight', 'isLeftRightDisabled'),

  // Resizing - Resize (scale applies while the ratio is kept, width/height while it is free)
  [PIN_ID.RESIZE_SCALE]: {
    bind: (r) => ({
      label: 'SCALE',
      min: 0,
      max: 1.0,
      step: 0.01,
      defaultValue: 1.0,
      value: r.currentScale,
      onChange: r.setScale,
      disabled: !r.hasSize || !r.ratioLocked,
    }),
    isTracked: (r) => r.ratioLocked,
  },
  [PIN_ID.RESIZE_WIDTH]: {
    bind: (r) => ({
      label: 'WIDTH',
      min: 1,
      max: r.maxSliderWidth,
      step: 1,
      defaultValue: r.croppedWidth,
      value: r.currentCroppedW,
      onChange: r.setCustomWidth,
      disabled: !r.hasSize || r.ratioLocked,
    }),
    isTracked: (r) => !r.ratioLocked,
  },
  [PIN_ID.RESIZE_HEIGHT]: {
    bind: (r) => ({
      label: 'HEIGHT',
      min: 1,
      max: r.maxSliderHeight,
      step: 1,
      defaultValue: r.croppedHeight,
      value: r.currentCroppedH,
      onChange: r.setCustomHeight,
      disabled: !r.hasSize || r.ratioLocked,
    }),
    isTracked: (r) => !r.ratioLocked,
  },

  // Export
  [PIN_ID.EXPORT_UPSCALE]: {
    bind: (u) => ({
      label: 'UPSCALE',
      min: 1,
      max: u.max,
      step: 1,
      defaultValue: 1,
      value: u.value,
      onChange: u.onChange,
      disabled: u.disabled,
    }),
    isTracked: (u) => !u.disabled,
  },
};

for (const pinId of Object.keys(PARAM_BY_PIN_ID)) {
  SLIDER_BINDINGS[pinId] = { bind: (ctx) => bindParam(pinId, ctx) };
}

/** Pin ids that have a slider binding (used by the registry test). */
export const BOUND_PIN_IDS = Object.keys(SLIDER_BINDINGS);

/* ---------------------------------- */
/* HOOKS: one slider                  */
/* ---------------------------------- */

const bindSlider = (pinId, ctx) => SLIDER_BINDINGS[pinId].bind(ctx);

export function useParamSlider(pinId) {
  return bindSlider(pinId, useParamsContext([pinId]));
}

export function useDitherSlider(pinId) {
  return bindSlider(pinId, useDitherContext());
}

export function usePaletteSlider(pinId) {
  return bindSlider(pinId, usePaletteContext());
}

export function useResizeSlider(pinId) {
  return bindSlider(pinId, useResizeControls());
}

export function useExportUpscaleSlider() {
  return bindSlider(PIN_ID.EXPORT_UPSCALE, useExportUpscale());
}

/* ---------------------------------- */
/* HOOK: Pinned page section status   */
/* ---------------------------------- */

const isValueModified = ({ value, defaultValue }) => {
  const num = Number(value);
  const def = Number(defaultValue);
  return Number.isFinite(num) && Number.isFinite(def) && Math.abs(num - def) > 1e-5;
};

const NO_STATUS = { isModified: false, reset: () => {} };

/**
 * Modified flag and reset action of each Pinned page section, computed only
 * over the pinned controls of that section.
 * @param {Record<string, string[]>} pinIdsBySection section id -> pinned ids
 * @returns {Record<string, { isModified: boolean, reset: () => void }>}
 */
export function usePinnedSectionStatus(pinIdsBySection) {
  const paramPins = [
    ...(pinIdsBySection.colors || []),
    ...(pinIdsBySection.noise || []),
    ...(pinIdsBySection.blur || []),
  ];
  const paramsCtx = useParamsContext(paramPins);
  const resetParamKeys = useParamsStore((s) => s.resetKeys);
  const ditherCtx = useDitherContext();
  const paletteCtx = usePaletteContext();
  const resizeCtx = useResizeControls();
  const upscaleCtx = useExportUpscale();

  const ctxBySection = {
    colors: paramsCtx,
    noise: paramsCtx,
    blur: paramsCtx,
    aspectRatio: resizeCtx,
    cropping: resizeCtx,
    resize: resizeCtx,
    palette: paletteCtx,
    dither: ditherCtx,
    export: upscaleCtx,
  };

  const status = {};
  for (const [sectionId, pinIds] of Object.entries(pinIdsBySection)) {
    const ctx = ctxBySection[sectionId];
    if (!ctx) {
      status[sectionId] = NO_STATUS;
      continue;
    }
    const modified = pinIds.filter((pinId) => {
      const binding = SLIDER_BINDINGS[pinId];
      if (!binding || (binding.isTracked && !binding.isTracked(ctx))) return false;
      return isValueModified(binding.bind(ctx));
    });
    const isParams = sectionId === 'colors' || sectionId === 'noise' || sectionId === 'blur';
    status[sectionId] = {
      isModified: modified.length > 0,
      reset: isParams
        // One store update for the whole section, like the Adjustments page.
        ? () => resetParamKeys(pinIds.map((pinId) => PARAM_BY_PIN_ID[pinId]?.key).filter(Boolean))
        : () => {
          for (const pinId of modified) {
            const props = SLIDER_BINDINGS[pinId].bind(ctx);
            props.onChange(props.defaultValue);
          }
        },
    };
  }
  return status;
}
