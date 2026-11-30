import { DITHER_METHOD, DITHER_CONTROLS } from '../stores/engine/ditherStore';
import { COLOR_CONTROLS, BLUR_CONTROLS, NOISE_CONTROLS } from '../stores/data/paramsStore';

const MIN_PALETTE_COLORS = 2;
const MAX_PALETTE_COLORS = 64;
const EXTRACT_METHODS = new Set(['median_cut', 'kmeans', 'octree']);
const DITHER_METHODS = new Set(Object.values(DITHER_METHOD));
const NUMERIC_PARAMS = { ...COLOR_CONTROLS, ...BLUR_CONTROLS, ...NOISE_CONTROLS };
const BOOLEAN_PARAMS = ['noiseEnabled', 'blurEnabled'];
const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function clampNumber(value, { min, max }, fallback) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function cleanString(value, fallback = '', maxLength = 64) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : fallback;
}

function normalizePalette(palette) {
  if (!isPlainObject(palette)) return null;

  const colors = Array.isArray(palette.colors)
    ? palette.colors
        .map((c) => (typeof c === 'string' ? c : c?.hex))
        .filter((hex) => typeof hex === 'string' && HEX_PATTERN.test(hex.trim()))
        .map((hex) => hex.trim())
        .slice(0, MAX_PALETTE_COLORS)
    : [];

  const extractMethod = EXTRACT_METHODS.has(palette.extractMethod) ? palette.extractMethod : null;
  const colorCount = Math.round(
    clampNumber(palette.colorCount, { min: MIN_PALETTE_COLORS, max: MAX_PALETTE_COLORS }, colors.length || 8)
  );

  if (!extractMethod && colors.length === 0 && typeof palette.id !== 'string') return null;

  return {
    id: typeof palette.id === 'string' && palette.id ? palette.id : null,
    name: cleanString(palette.name, 'Palette'),
    extractMethod,
    colors,
    colorCount,
  };
}

function normalizeDither(dither) {
  if (!isPlainObject(dither)) return null;
  return {
    enabled: typeof dither.enabled === 'boolean' ? dither.enabled : true,
    method: DITHER_METHODS.has(dither.method) ? dither.method : DITHER_METHOD.FLOYD_STEINBERG,
    amount: clampNumber(dither.amount, DITHER_CONTROLS.amount, DITHER_CONTROLS.amount.default),
    matrixScale: Math.round(clampNumber(dither.matrixScale, DITHER_CONTROLS.matrixScale, DITHER_CONTROLS.matrixScale.default)),
    seed: clampNumber(dither.seed, DITHER_CONTROLS.seed, DITHER_CONTROLS.seed.default),
  };
}

/** Only known parameter keys survive, so a template can never overwrite store actions. */
function normalizeParams(params) {
  if (!isPlainObject(params)) return null;
  const out = {};
  for (const [key, cfg] of Object.entries(NUMERIC_PARAMS)) {
    if (params[key] === undefined) continue;
    const value = clampNumber(params[key], cfg, undefined);
    if (value !== undefined) out[key] = value;
  }
  for (const key of BOOLEAN_PARAMS) {
    if (typeof params[key] === 'boolean') out[key] = params[key];
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Validates and normalizes a template coming from anywhere (built-in list,
 * persisted LAST USED, pasted JSON). Returns null when nothing usable is left.
 */
export function normalizeTemplate(raw) {
  if (!isPlainObject(raw)) return null;

  const template = {
    id: cleanString(raw.id, 'current'),
    name: cleanString(raw.name, 'TEMPLATE'),
    author: cleanString(raw.author, 'you'),
    palette: normalizePalette(raw.palette),
    dither: normalizeDither(raw.dither),
    params: normalizeParams(raw.params),
    pinnedIds: Array.isArray(raw.pinnedIds)
      ? raw.pinnedIds.filter((id) => typeof id === 'string' && id.length > 0)
      : null,
  };

  if (!template.palette && !template.dither && !template.params && !template.pinnedIds) {
    return null;
  }
  return template;
}
