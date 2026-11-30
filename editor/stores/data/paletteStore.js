import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { blendHex } from '../../utils/colorMath';
import { sortColors } from '../../utils/colorConversions';
import { getPaletteReference } from '../../utils/canvasRegistry';
import useProcessingStore from '../engine/processingStore';
import usePerformanceStore from '../engine/performanceStore';
import useGifStore from '../media/gifStore';
import {
  arrayOf,
  asBoolean,
  asEnum,
  asHexColor,
  asNumber,
  asString,
  createPersistOptions,
  isPlainObject,
  nullable,
  shape,
} from '../persistUtils';

export const MAX_PALETTE_COLORS = 64;
export const MIN_PALETTE_COLORS = 2;

let latestGenerationToken = 0;

// Single images above this size are downsampled before palette extraction.
const PALETTE_SAMPLE_MAX_SIDE = 512;
const PALETTE_SAMPLE_MAX_PIXELS = PALETTE_SAMPLE_MAX_SIDE * PALETTE_SAMPLE_MAX_SIDE;

/** Invalidates any in-flight extraction so it cannot overwrite a palette the user just chose. */
function cancelPendingGeneration() {
  latestGenerationToken += 1;
}

const IDLE_GENERATION_FLAGS = { isGeneratingPalette: false, isAutoExtracting: false };

/**
 * Wraps a manual palette updater: when it actually changes the palette, any
 * extraction still running is cancelled and the generation flags are cleared.
 */
function manualPaletteChange(updater) {
  return (state) => {
    const next = updater(state);
    if (!next || next === state) return state;
    cancelPendingGeneration();
    return { ...next, ...IDLE_GENERATION_FLAGS };
  };
}

// A job that takes longer than this is considered stuck: the worker is
// terminated and replaced, since it cannot be interrupted mid-computation.
const PALETTE_JOB_TIMEOUT_MS = 20000;

let paletteWorker = null;
let paletteWorkerJobId = 0;
const paletteWorkerJobs = new Map();

function settlePaletteJob(jobId, fn) {
  const job = paletteWorkerJobs.get(jobId);
  if (!job) return;
  paletteWorkerJobs.delete(jobId);
  fn(job);
}

function rejectAllPaletteJobs(error) {
  for (const jobId of [...paletteWorkerJobs.keys()]) {
    settlePaletteJob(jobId, (job) => job.reject(error));
  }
}

function createPaletteWorker() {
  if (typeof Worker === 'undefined') return null;
  const worker = new Worker(new URL('../../workers/paletteWorker.js', import.meta.url), { type: 'module' });

  worker.onmessage = (event) => {
    if (worker !== paletteWorker) return;
    const { jobId, palette, error, aborted } = event.data || {};
    settlePaletteJob(jobId, (job) => {
      if (aborted) {
        job.resolve([]);
        return;
      }
      if (error) {
        job.reject(new Error(error));
        return;
      }
      job.resolve(Array.isArray(palette) ? palette : []);
    });
  };

  worker.onerror = (event) => {
    if (worker !== paletteWorker) return;
    rejectAllPaletteJobs(new Error(event?.message || 'Palette worker crashed'));
  };

  return worker;
}

/**
 * Terminates the current worker (stopping whatever it is computing), rejects
 * every job it still had, and starts a fresh one for the next extraction.
 */
function restartPaletteWorker(reason) {
  const previous = paletteWorker;
  paletteWorker = null;
  if (previous) {
    try { previous.terminate(); } catch { /* ignore */ }
  }
  rejectAllPaletteJobs(new Error(reason || 'Palette worker restarted'));
  paletteWorker = createPaletteWorker();
}

paletteWorker = createPaletteWorker();

/* ---------------------------------- */
/* CONSTANTS                          */
/* ---------------------------------- */

export const EXTRACT_METHOD = {
  MEDIAN_CUT: 'median_cut',
  OCTREE:     'octree',
  KMEANS:     'kmeans',
  CUSTOM:     'custom',
};

export const SAMPLE_FRAME_MODE = {
  CURRENT:  'current',
  SELECTED: 'selected',
};

export const AUTOFIT_METHOD = {
  MEDIAN_CUT:    'median_cut',
  ADD_MIDPOINTS: 'add_midpoints',
  INTERPOLATE:   'interpolate',
};

/* ---------------------------------- */
/* HELPERS                            */
/* ---------------------------------- */

let _uid = 1;

function makeColor(hex, locked = false) {
  return { id: _uid++, hex, locked, hidden: false };
}

function downsampleFramePixels(srcPixels, srcWidth, srcHeight, maxDim = 128) {
  if (!srcPixels || !srcWidth || !srcHeight) return null;
  const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
  if (scale >= 1) {
    return { pixels: new Uint8ClampedArray(srcPixels), width: srcWidth, height: srcHeight };
  }
  const dstWidth = Math.max(1, Math.round(srcWidth * scale));
  const dstHeight = Math.max(1, Math.round(srcHeight * scale));
  const dstPixels = new Uint8ClampedArray(dstWidth * dstHeight * 4);
  const xRatio = srcWidth / dstWidth;
  const yRatio = srcHeight / dstHeight;
  for (let y = 0; y < dstHeight; y++) {
    const srcY = Math.min(srcHeight - 1, Math.floor(y * yRatio));
    const srcRow = srcY * srcWidth;
    const dstRow = y * dstWidth;
    for (let x = 0; x < dstWidth; x++) {
      const srcX = Math.min(srcWidth - 1, Math.floor(x * xRatio));
      const srcIdx = (srcRow + srcX) * 4;
      const dstIdx = (dstRow + x) * 4;
      dstPixels[dstIdx] = srcPixels[srcIdx];
      dstPixels[dstIdx + 1] = srcPixels[srcIdx + 1];
      dstPixels[dstIdx + 2] = srcPixels[srcIdx + 2];
      dstPixels[dstIdx + 3] = srcPixels[srcIdx + 3];
    }
  }
  return { pixels: dstPixels, width: dstWidth, height: dstHeight };
}

function logPaletteTime(method, count, duration) {
  if (!import.meta.env?.DEV) return;

  console.log(
    `%c[PaletteWorker]%c\u00A0Palette generated in ${duration.toFixed(2)}ms (Method: ${method}, Colors: ${count})`,
    'color: #4f46e5; font-weight: bold;',
    'color: inherit;'
  );
}

function runExtractionAsync(target, method, count, options = {}) {
  if (!paletteWorker) {
    return Promise.reject(new Error('Palette worker is unavailable'));
  }

  const startTs = performance.now();
  const jobId = ++paletteWorkerJobId;
  const isMultiFrame = Array.isArray(target);

  const transferables = [];
  let payload;

  if (isMultiFrame) {
    const framesPayload = target.map((f) => {
      const copy = new Uint8ClampedArray(f.pixels);
      transferables.push(copy.buffer);
      return {
        width: f.width,
        height: f.height,
        pixels: copy.buffer,
      };
    });
    payload = {
      jobId,
      frames: framesPayload,
      method,
      count,
    };
  } else {
    const bufferCopy = new Uint8ClampedArray(target);
    transferables.push(bufferCopy.buffer);
    payload = {
      jobId,
      pixels: bufferCopy.buffer,
      width: options.width,
      height: options.height,
      method,
      count,
    };
  }

  return new Promise((resolve, reject) => {
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) return;
      console.warn('[palette] Worker timed out, restarting it');
      // Rejects this job (and any job queued behind it) and frees the worker.
      restartPaletteWorker('Palette extraction timed out');
    }, PALETTE_JOB_TIMEOUT_MS);

    const wrappedResolve = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      
      const duration = performance.now() - startTs;
      logPaletteTime(method, count, duration);

      resolve(result);
    };

    const wrappedReject = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    };

    paletteWorkerJobs.set(jobId, { resolve: wrappedResolve, reject: wrappedReject });

    try {
      paletteWorker.postMessage(payload, transferables);
    } catch (error) {
      paletteWorkerJobs.delete(jobId);
      clearTimeout(timeout);
      settled = true;
      reject(error);
    }
  });
}

function syncUidWithColors(colors = []) {
  const maxId = colors.reduce((acc, color) => Math.max(acc, Number(color?.id) || 0), 0);
  _uid = Math.max(_uid, maxId + 1);
}

/* ---------------------------------- */
/* DEFAULT STATE                      */
/* ---------------------------------- */

const DEFAULT_PALETTE = [
  '#1a1a2e', '#16213e', '#0f3460', '#533483',
  '#e94560', '#f5a623', '#f8e71c', '#7ed321',
].map(h => makeColor(h));

const DEFAULT_PALETTE_SETTINGS = {
  colorCount: 8,
  autoFit: false,
  autoFitMethod: AUTOFIT_METHOD.MEDIAN_CUT,
  method: EXTRACT_METHOD.OCTREE,
  sampleFrameMode: SAMPLE_FRAME_MODE.CURRENT,
};

const BUILTIN_PALETTES = [
  {
    id: 'builtin-1b',
    name: '1bit',
    colors: ['#000000', '#FFFFFF']
  },
  {
    id: 'builtin-dawnbringer16',
    name: 'DawnBringer 16',
    colors: ['#140c1c', '#442434', '#30346d', '#4e4a4e', '#854c30', '#346524', '#d04648', '#757161', '#597dce', '#d27d2c', '#8595a1', '#6daa2c', '#d2aa99', '#6dc2ca', '#dad45e', '#deeed6'],
  },
  {
    id: 'builtin-cga4',
    name: 'CGA Palette 1',
    colors: ['#000000', '#55ffff', '#ff55ff', '#ffffff'],
  },
  {
    id: 'builtin-gameboy',
    name: 'Game Boy',
    colors: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  },
  {
    id: 'builtin-pico8',
    name: 'PICO-8',
    colors: ['#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa'],
  },
  {
    id: 'builtin-endesga32',
    name: 'Endesga 32',
    colors: ['#be4a2f', '#d77643', '#ead4aa', '#e4a672', '#b86f50', '#733e39', '#3e2731', '#a22633', '#e43b44', '#f77622', '#feae34', '#fee761', '#63c74d', '#3e8948', '#265c42', '#193c3e', '#124e89', '#0099db', '#2ce8f5', '#ffffff', '#c0cbdc', '#8b9bb4', '#5a6988', '#3a4466', '#262b44', '#181425', '#ff0044', '#68386c', '#b55088', '#f6757a', '#e8b796', '#c28569'],
  },
  {
    id: 'builtin-resurrect64',
    name: 'Resurrect 64',
    colors: ['#2e222f', '#3e3546', '#625565', '#966c6c', '#ab947a', '#694f62', '#7f708a', '#9babb2', '#c7dcd0', '#ffffff', '#6e2727', '#b33831', '#ea4f36', '#f57d4a', '#ae2334', '#e83b3b', '#fb6b1d', '#f79617', '#f9c22b', '#7a3045', '#9e4539', '#cd683d', '#e6904e', '#fbb954', '#4c3e24', '#676633', '#a2a947', '#d5e04b', '#fbff86', '#165a4c', '#239063', '#1ebc73', '#91db69', '#cddf6c', '#313638', '#374e4a', '#547e64', '#92a984', '#b2ba90', '#0b5e65', '#0b8a8f', '#0eaf9b', '#30e1b9', '#8ff8e2', '#323353', '#484a77', '#4d65b4', '#4d9be6', '#8fd3ff', '#45293f', '#6b3e75', '#905ea9', '#a884f3', '#eaaded', '#753c54', '#a24b6f', '#cf657f', '#ed8099', '#831c5d', '#c32454', '#f04f78', '#f68181', '#fca790', '#fdcbb0'],
  },
  {
    id: 'builtin-sweetie16',
    name: 'Sweetie 16',
    colors: ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57'],
  },
  {
    id: 'builtin-zughy32',
    name: 'Zughy 32',
    colors: ['#472d3c', '#5e3643', '#7a444a', '#a05b53', '#bf7958', '#eea160', '#f4cca1', '#b6d53c', '#71aa34', '#397b44', '#3c5956', '#302c2e', '#5a5353', '#7d7071', '#a0938e', '#cfc6b8', '#dff6f5', '#8aebf1', '#28ccdf', '#3978a8', '#394778', '#39314b', '#564064', '#8e478c', '#cd6093', '#ffaeb6', '#f4b41b', '#f47e1b', '#e6482e', '#a93b3b', '#827094', '#4f546b'],
  },
  {
    id: 'builtin-oil6',
    name: 'Oil 6',
    colors: ['#fbf5ef', '#f2d3ab', '#c69fa5', '#8b6d9c', '#494d7e', '#272744'],
  },
  {
    id: 'builtin-apollo16',
    name: 'Apollo 16',
    colors: ['#172038', '#253a5e', '#3c5e8b', '#4f8fba', '#73bed3', '#a4dddb', '#19332d', '#25562e', '#468232', '#75a743', '#a8ca58', '#d0da91', '#4d2b32', '#7a4841', '#ad7757', '#c09473'],
  },
  {
    id: 'builtin-ega16',
    name: 'EGA 16',
    colors: ['#000000', '#0000aa', '#00aa00', '#00aaaa', '#aa0000', '#aa00aa', '#aa5500', '#aaaaaa', '#555555', '#5555ff', '#55ff55', '#55ffff', '#ff5555', '#ff55ff', '#ffff55', '#ffffff'],
  },
  {
    id: 'builtin-appleii-lores',
    name: 'Apple II Lo-Res',
    colors: ['#000000', '#722640', '#40337f', '#e434fe', '#0e5940', '#808080', '#1b9afe', '#bfb3ff', '#403b00', '#e46501', '#808080', '#fe9980', '#1bd901', '#bfbfbf', '#83f0ff', '#ffffff'],
  },
  {
    id: 'builtin-c64',
    name: 'Commodore 64',
    colors: ['#000000', '#ffffff', '#880000', '#aaffee', '#cc44cc', '#00cc55', '#0000aa', '#eeee77', '#dd8855', '#664400', '#ff7777', '#333333', '#777777', '#aaff66', '#0088ff', '#bbbbbb'],
  },
  {
    id: 'builtin-nes',
    name: 'Nintendo Entertainment System',
    colors: ['#000000', '#fcfcfc', '#f8f8f8', '#bcbcbc', '#7c7c7c', '#a4e4fc', '#3cbcfc', '#0078f8', '#0000fc', '#b8b8f8', '#6888fc', '#0058f8', '#0000bc', '#d8b8f8', '#9878f8', '#6844fc', '#4428bc', '#f8b8f8', '#f878f8', '#d800cc', '#940084', '#f8a4c0', '#f85898', '#e40058', '#a80020', '#f0d0b0', '#f87858', '#f83800', '#a81000', '#fce0a8', '#fca044', '#e45c10', '#881400', '#f8d878', '#f8b800', '#ac7c00', '#503000', '#d8f878', '#b8f818', '#00b800', '#007800', '#b8f8b8', '#58d854', '#00a800', '#006800', '#b8f8d8', '#58f898', '#00a844', '#005800', '#00fcfc', '#00e8d8', '#008888', '#004058', '#f8d8f8', '#787878'],
  },
  {
    id: 'builtin-vga256-16',
    name: 'VGA 16 Core',
    colors: ['#000000', '#800000', '#008000', '#808000', '#000080', '#800080', '#008080', '#c0c0c0', '#808080', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#ffffff'],
  },
  {
    id: 'builtin-bloody',
    name: 'Bloody',
    colors: ['#000000', '#ffffff', '#b31010'],
  },
];

function makeDefaultPalette() {
  return DEFAULT_PALETTE.map((color) => ({
    ...color,
    id: _uid++,
  }));
}

function normalizeHex(hex) {
  const raw = String(hex || '').trim().replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw.split('').map((c) => c + c).join('').toLowerCase()}`;
  }
  return null;
}

function normalizePaletteHexList(list) {
  const unique = [];
  const seen = new Set();

  for (const entry of list || []) {
    const hex = normalizeHex(entry);
    if (!hex || seen.has(hex)) continue;
    seen.add(hex);
    unique.push(hex);
    if (unique.length >= MAX_PALETTE_COLORS) break;
  }

  return unique;
}

function splitColors(colors = []) {
  return {
    used: colors.filter((c) => !c.hidden),
    unused: colors.filter((c) => c.hidden),
  };
}

function samePaletteSnapshot(a, b) {
  if (!a || !b || a.name !== b.name) return false;
  if (!Array.isArray(a.colors) || !Array.isArray(b.colors)) return false;
  if (a.colors.length !== b.colors.length) return false;
  return a.colors.every((hex, i) => hex === b.colors[i]);
}

/**
 * In CUSTOM mode `lastAppliedPalette` mirrors the visible colors and the
 * palette name. Returns the patch that keeps it in sync, or null when it is
 * already up to date (or the palette is not custom / too small).
 */
function lastAppliedPatch(state) {
  if (state.method !== EXTRACT_METHOD.CUSTOM) return null;
  const visible = normalizePaletteHexList(
    (state.colors || []).filter((c) => !c.hidden).map((c) => c.hex),
  );
  if (visible.length < MIN_PALETTE_COLORS) return null;
  const next = {
    name: String(state.customPaletteName || 'Custom Palette').trim() || 'Custom Palette',
    colors: visible,
  };
  return samePaletteSnapshot(state.lastAppliedPalette, next) ? null : { lastAppliedPalette: next };
}

/** Wraps an updater that edits the palette so lastAppliedPalette follows it in the same update. */
function customEdit(updater) {
  return (state) => {
    const patch = updater(state);
    if (!patch || patch === state) return patch;
    const sync = lastAppliedPatch({ ...state, ...patch });
    return sync ? { ...patch, ...sync } : patch;
  };
}

function toCustomPresetName(name) {
  const raw = String(name || '').trim() || 'Custom Palette';
  return raw.toLowerCase().startsWith('(custom) ') ? raw : `(custom) ${raw}`;
}

/* ---------------------------------- */
/* PERSISTENCE                        */
/* ---------------------------------- */

function persistedColor(value) {
  if (!isPlainObject(value)) return undefined;
  const id = asNumber(value.id, { min: 1, integer: true });
  const hex = asHexColor(value.hex);
  if (id === undefined || hex === undefined) return undefined;
  const color = { id, hex, locked: value.locked === true, hidden: value.hidden === true };
  if (value.isPadded === true) color.isPadded = true;
  return color;
}

const persistedHexList = arrayOf(asHexColor, {
  minLength: MIN_PALETTE_COLORS,
  maxLength: MAX_PALETTE_COLORS,
  uniqueBy: (hex) => hex,
});

const PALETTE_PERSIST_SCHEMA = {
  colorCount: (v) => asNumber(v, { min: MIN_PALETTE_COLORS, max: MAX_PALETTE_COLORS, integer: true }),
  autoFit: asBoolean,
  autoFitMethod: (v) => asEnum(v, AUTOFIT_METHOD),
  method: (v) => asEnum(v, EXTRACT_METHOD),
  colors: arrayOf(persistedColor, { maxLength: MAX_PALETTE_COLORS, uniqueBy: (c) => c.id }),
  customPaletteName: (v) => asString(v, { maxLength: 64 }),
  lastAppliedPalette: nullable(shape({
    name: (v) => asString(v, { maxLength: 64 }),
    colors: persistedHexList,
  })),
  selectedLibraryPaletteId: nullable((v) => asString(v, { maxLength: 128, allowEmpty: false })),
  userPalettes: arrayOf(
    shape({
      id: (v) => asString(v, { maxLength: 128, allowEmpty: false }),
      name: (v) => asString(v, { maxLength: 64 }),
      colors: persistedHexList,
    }),
    { maxLength: 64, uniqueBy: (entry) => entry.id },
  ),
};

/**
 * Cross-field rules for a loaded palette: a dangling library selection is
 * cleared, and a palette with too few usable colors is rebuilt from the
 * selected library entry when there is one (otherwise the default palette
 * stays).
 */
function sanitizePersistedPalette(fields, current) {
  const out = { ...fields };
  const userPalettes = out.userPalettes ?? current.userPalettes ?? [];
  const library = [...userPalettes, ...BUILTIN_PALETTES];

  if (out.selectedLibraryPaletteId && !library.some((p) => p.id === out.selectedLibraryPaletteId)) {
    out.selectedLibraryPaletteId = null;
  }

  if (out.colors && out.colors.filter((c) => !c.hidden).length < MIN_PALETTE_COLORS) {
    delete out.colors;
  }

  if (!out.colors) {
    const selected = out.selectedLibraryPaletteId
      ? library.find((p) => p.id === out.selectedLibraryPaletteId)
      : null;
    const normalized = normalizePaletteHexList(selected?.colors || []);
    if (selected && normalized.length >= MIN_PALETTE_COLORS) {
      const isBuiltinPreset = BUILTIN_PALETTES.some((p) => p.id === selected.id);
      const nextName = isBuiltinPreset ? toCustomPresetName(selected.name) : selected.name;
      const nextCount = Math.max(MIN_PALETTE_COLORS, Math.min(MAX_PALETTE_COLORS, normalized.length));
      out.method = EXTRACT_METHOD.CUSTOM;
      out.customPaletteName = nextName;
      out.colorCount = nextCount;
      out.colors = normalized.map((hex, index) => ({ ...makeColor(hex), hidden: index >= nextCount, locked: false }));
      out.lastAppliedPalette = { name: nextName, colors: normalized };
    }
    return out;
  }

  // A custom palette shows exactly colorCount colors.
  if ((out.method ?? current.method) === EXTRACT_METHOD.CUSTOM) {
    const visible = out.colors.filter((c) => !c.hidden).length;
    out.colorCount = Math.max(MIN_PALETTE_COLORS, Math.min(MAX_PALETTE_COLORS, visible));
  }

  return out;
}

/* ---------------------------------- */
/* STORE                              */
/* ---------------------------------- */

const usePaletteStore = create(persist((set, get) => ({

  /* ---- settings ---- */
  ...DEFAULT_PALETTE_SETTINGS,

  /* ---- palette ---- */
  colors: makeDefaultPalette(),
  isGeneratingPalette: false,
  isAutoExtracting: false,
  customPaletteName: 'Custom Palette',
  lastAppliedPalette: null,
  selectedLibraryPaletteId: null,
  userPalettes: [],
  builtinPalettes: BUILTIN_PALETTES,

  /* ---- actions ---- */

  setColorCount: (n) => {
    set(customEdit((s) => {
      const nextCount = Math.max(MIN_PALETTE_COLORS, Math.min(MAX_PALETTE_COLORS, Number(n) || MIN_PALETTE_COLORS));

      if (s.method === EXTRACT_METHOD.CUSTOM) {
        const { used, unused } = splitColors(s.colors);

        if (nextCount < used.length) {
          const keepUsed = used.slice(0, nextCount);
          const trimmed = used.slice(nextCount);
          const movedToUnused = trimmed
            .filter((c) => !c.isPadded)
            .map((c) => ({ ...c, hidden: true }));
          return { colorCount: nextCount, colors: [...keepUsed, ...movedToUnused, ...unused] };
        }

        if (nextCount > used.length) {
          const need = nextCount - used.length;
          const reveal = unused.slice(0, need).map((c) => ({ ...c, hidden: false }));
          const remainingUnused = unused.slice(need);
          const missing = Math.max(0, need - reveal.length);
          const padded = Array.from({ length: missing }, () => ({
            ...makeColor('#000000'),
            isPadded: true,
            hidden: false,
          }));
          return { colorCount: nextCount, colors: [...used, ...reveal, ...padded, ...remainingUnused] };
        }

        return { colorCount: nextCount };
      }

      return { colorCount: nextCount };
    }));
  },


  setAutoFit:       (v) => set({ autoFit: v }),
  setAutoFitMethod: (m) => set({ autoFitMethod: m }),

  setSampleFrameMode: (mode) => {
    const valid = mode === SAMPLE_FRAME_MODE.SELECTED ? SAMPLE_FRAME_MODE.SELECTED : SAMPLE_FRAME_MODE.CURRENT;
    set({ sampleFrameMode: valid });
  },

  setMethod: (m) => {
    if (m === EXTRACT_METHOD.CUSTOM) {
      // keep current palette but unlock everything
      set(manualPaletteChange(customEdit((s) => ({
        method: EXTRACT_METHOD.CUSTOM,
        customPaletteName: s.customPaletteName || 'Custom Palette',
        colors: s.colors.map(c => ({ ...c, locked: false })),
      }))));
      return;
    }

    set({ method: m });
  },

  clearPaletteCache: () => {
    // No-op: palette is always regenerated
  },

  generatePalette: async () => {
    const { beginPaletteProcessing, endPaletteProcessing } = useProcessingStore.getState();
    const generationToken = ++latestGenerationToken;
    const isLatest = () => generationToken === latestGenerationToken;
    const paletteGenerationStart = performance.now();
    let recordedDuration = null;

    beginPaletteProcessing();
    usePerformanceStore.getState().setCurrentPhase('palette');
    set({ isGeneratingPalette: true, isAutoExtracting: true });

    try {
      const { method, colorCount, colors, sampleFrameMode } = get();

      // In CUSTOM mode the palette is user-authored and must never be regenerated.
      if (method === EXTRACT_METHOD.CUSTOM) return;

      const locked = (Array.isArray(colors) ? colors : []).filter((c) => c?.locked);
      const slots = colorCount - locked.length;

      if (slots <= 0) {
        if (isLatest()) set({ colors: locked.slice(0, colorCount) });
        return;
      }

      let extractionTarget = null;
      let extractionOptions = {};

      if (sampleFrameMode === SAMPLE_FRAME_MODE.SELECTED) {
        const gifState = useGifStore.getState();
        const frames = gifState.frames || [];
        if (frames.length > 1) {
          const selectedIndices = gifState.selectedFrameIndices?.length > 0
            ? gifState.selectedFrameIndices
            : frames.map((_, i) => i);

          const sampledFrames = [];
          for (const idx of selectedIndices) {
            const frame = frames[idx];
            if (!frame) continue;
            const rendered = (frame.originId ? gifState.renderedFrames?.[frame.originId] : null) || gifState.renderedFrames?.[idx];
            const rawPixels = rendered?.referencePixels || frame.pixels;
            const rawWidth = rendered?.width || frame.width;
            const rawHeight = rendered?.height || frame.height;
            if (rawPixels && rawWidth && rawHeight) {
              const downsampled = downsampleFramePixels(rawPixels, rawWidth, rawHeight, 128);
              if (downsampled) {
                sampledFrames.push(downsampled);
              }
            }
          }

          if (sampledFrames.length > 1) {
            extractionTarget = sampledFrames;
          } else if (sampledFrames.length === 1) {
            extractionTarget = sampledFrames[0].pixels;
            extractionOptions = { width: sampledFrames[0].width, height: sampledFrames[0].height };
          }
        }
      }

      if (!extractionTarget) {
        const reference = getPaletteReference();
        if (!reference?.pixels) return;
        // Large single images are sampled down like GIF frames: the extraction
        // result is visually identical and it avoids 20s worker timeouts.
        const width = reference.width || 1;
        const height = reference.height || 1;
        const downsampled = width * height > PALETTE_SAMPLE_MAX_PIXELS
          ? downsampleFramePixels(reference.pixels, width, height, PALETTE_SAMPLE_MAX_SIDE)
          : null;
        extractionTarget = downsampled ? downsampled.pixels : reference.pixels;
        extractionOptions = downsampled
          ? { width: downsampled.width, height: downsampled.height }
          : { width, height };
      }

      const extracted = await runExtractionAsync(extractionTarget, method, slots, extractionOptions);

      // A newer generation, or a manual palette change, superseded this one.
      if (!isLatest()) return;

      const newColors = [
        ...locked,
        ...extracted.map((h) => makeColor(h)),
      ].slice(0, colorCount);

      set({ colors: newColors });
      recordedDuration = performance.now() - paletteGenerationStart;
    } catch (error) {
      console.error('[palette] generation failed:', error);
    } finally {
      if (isLatest()) {
        set({ isGeneratingPalette: false });
        // Give subscribers one tick to see the new colors as "auto" changes.
        setTimeout(() => {
          if (isLatest()) set({ isAutoExtracting: false });
        }, 50);
      }
      if (usePerformanceStore.getState().currentPhase === 'palette') {
        usePerformanceStore.getState().setCurrentPhase(null);
      }
      usePerformanceStore.getState().recordPaletteGeneration(
        recordedDuration ?? (performance.now() - paletteGenerationStart),
        { cached: false }
      );
      endPaletteProcessing();
    }
  },

  setColor: (id, hex) => set(customEdit(s => ({
    colors: s.colors.map(c => c.id === id ? { ...c, hex: normalizeHex(hex) || c.hex, isPadded: false } : c),
  }))),

  updateMultipleColors: (updates) => set(customEdit((s) => ({
    colors: s.colors.map((c) => {
      const nextHex = updates[c.id];
      if (!nextHex) return c;
      return { ...c, hex: normalizeHex(nextHex) || c.hex, isPadded: false };
    }),
  }))),

  sortCustomColors: (criteria) => set(customEdit((s) => {
    const { used, unused } = splitColors(s.colors);
    const sortedUsed = sortColors(used, criteria);
    return { colors: [...sortedUsed, ...unused] };
  })),

  setCustomPaletteName: (name) => set(customEdit(() => ({
    customPaletteName: String(name || '').slice(0, 64),
  }))),

  toggleLock: (id) => set(s => ({
    colors: s.colors.map(c => c.id === id ? { ...c, locked: !c.locked } : c),
  })),

  removeColor: (id) => set(customEdit((s) => {
    const target = s.colors.find((c) => c.id === id);
    if (!target) return s;

    const colors = s.colors.filter(c => c.id !== id);
    const activeCount = colors.filter(c => !c.hidden).length;
    // A palette always keeps at least MIN_PALETTE_COLORS visible colors.
    if (!target.hidden && activeCount < MIN_PALETTE_COLORS) return s;
    const nextCount = target.hidden
      ? s.colorCount
      : Math.max(MIN_PALETTE_COLORS, Math.min(s.colorCount - 1, activeCount));

    return { colors, colorCount: nextCount };
  })),

  addColor: () => set(customEdit((s) => {
    const active = s.colors.filter(c => !c.hidden);
    const hidden = s.colors.filter(c => c.hidden);
    if (active.length + hidden.length >= MAX_PALETTE_COLORS) return s;

    const last = active[active.length - 1];
    const prev = active[active.length - 2];
    const newHex = prev
      ? blendHex(last.hex, prev.hex)
      : last ? blendHex(last.hex, '#808080') : '#808080';

    const canIncreaseUsed = s.colorCount < MAX_PALETTE_COLORS;
    const newColor = makeColor(newHex);

    if (canIncreaseUsed) {
      return {
        colorCount: s.colorCount + 1,
        colors: [...active, { ...newColor, hidden: false }, ...hidden],
      };
    }

    return { colors: [...active, { ...newColor, hidden: true }, ...hidden] };
  })),

  reorderColors: (fromId, toId) => set(customEdit((s) => {
    if (fromId === toId) return s;
    const fromIndex = s.colors.findIndex((c) => c.id === fromId);
    const toIndex = s.colors.findIndex((c) => c.id === toId);
    if (fromIndex < 0 || toIndex < 0) return s;

    const next = [...s.colors];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    return { colors: next };
  })),

  moveColorCustom: (fromId, toId) => set(customEdit((s) => {
    const source = s.colors.find((c) => c.id === fromId);
    const target = s.colors.find((c) => c.id === toId);
    if (!source || !target || source.id === target.id) return s;

    const { used, unused } = splitColors(s.colors);

    if (source.hidden && !target.hidden) {
      const sourceUnusedIndex = unused.findIndex((c) => c.id === source.id);
      const targetUsedIndex = used.findIndex((c) => c.id === target.id);
      if (sourceUnusedIndex < 0 || targetUsedIndex < 0) return s;

      const nextUsed = [...used];
      const nextUnused = [...unused];
      const [picked] = nextUnused.splice(sourceUnusedIndex, 1);
      nextUsed.splice(targetUsedIndex, 0, { ...picked, hidden: false });

      if (nextUsed.length > s.colorCount) {
        const movedOut = nextUsed.pop();
        if (movedOut) {
          nextUnused.unshift({ ...movedOut, hidden: true });
        }
      }

      return {
        colors: [
          ...nextUsed.map((c) => ({ ...c, hidden: false })),
          ...nextUnused.map((c) => ({ ...c, hidden: true })),
        ],
      };
    }

    const fromIndex = s.colors.findIndex((c) => c.id === fromId);
    const toIndex = s.colors.findIndex((c) => c.id === toId);
    if (fromIndex < 0 || toIndex < 0) return s;

    const next = [...s.colors];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    return { colors: next };
  })),

  applyPaletteByHexes: (hexes, name = null, persistAsUser = false) => set(manualPaletteChange((s) => {
    const normalized = normalizePaletteHexList(hexes);
    if (normalized.length < MIN_PALETTE_COLORS) return s;

    const nextCount = Math.max(MIN_PALETTE_COLORS, Math.min(MAX_PALETTE_COLORS, normalized.length));
    const colors = normalized.map((hex, index) => ({ ...makeColor(hex), hidden: index >= nextCount, locked: false }));

    const updates = {
      method: EXTRACT_METHOD.CUSTOM,
      customPaletteName: String(name || 'Custom Palette').trim() || 'Custom Palette',
      colorCount: nextCount,
      colors,
      lastAppliedPalette: {
        name: String(name || 'Custom Palette').trim() || 'Custom Palette',
        colors: normalized,
      },
      selectedLibraryPaletteId: null,
    };

    if (persistAsUser) {
      const paletteName = String(name || `Imported ${new Date().toLocaleDateString()}`).trim() || 'Imported Palette';
      const entry = {
        id: `user-${Date.now()}`,
        name: paletteName,
        colors: normalized,
      };
      updates.userPalettes = [entry, ...s.userPalettes].slice(0, 64);
      updates.selectedLibraryPaletteId = entry.id;
    }

    return updates;
  })),

  saveCurrentPaletteToLibrary: () => set((s) => {
    const visible = s.colors.filter((c) => !c.hidden).map((c) => c.hex);
    const normalized = normalizePaletteHexList(visible);
    if (normalized.length < MIN_PALETTE_COLORS) return s;

    const name = String(s.customPaletteName || 'Custom Palette').trim() || 'Custom Palette';
    const entry = {
      id: `user-${Date.now()}`,
      name,
      colors: normalized,
    };

    return {
      lastAppliedPalette: {
        name,
        colors: normalized,
      },
      selectedLibraryPaletteId: entry.id,
      userPalettes: [entry, ...s.userPalettes].slice(0, 64),
    };
  }),

  applyLibraryPaletteById: (paletteId) => set(manualPaletteChange((s) => {
    const all = [...s.userPalettes, ...s.builtinPalettes];
    const entry = all.find((p) => p.id === paletteId);
    if (!entry) return s;

    const normalized = normalizePaletteHexList(entry.colors);
    if (normalized.length < MIN_PALETTE_COLORS) return s;

    const nextCount = Math.max(MIN_PALETTE_COLORS, Math.min(MAX_PALETTE_COLORS, normalized.length));
    const colors = normalized.map((hex, index) => ({ ...makeColor(hex), hidden: index >= nextCount, locked: false }));

    const isBuiltinPreset = s.builtinPalettes.some((p) => p.id === entry.id);
    const nextName = isBuiltinPreset ? toCustomPresetName(entry.name) : entry.name;

    return {
      method: EXTRACT_METHOD.CUSTOM,
      colorCount: nextCount,
      customPaletteName: nextName,
      colors,
      selectedLibraryPaletteId: entry.id,
      lastAppliedPalette: {
        name: nextName,
        colors: normalized,
      },
    };
  })),

  importUserPalettes: (palettes = []) => set((s) => {
    const normalized = (Array.isArray(palettes) ? palettes : [])
      .map((entry, index) => {
        const colors = normalizePaletteHexList(entry?.colors || []);
        if (colors.length < MIN_PALETTE_COLORS) return null;
        return {
          id: entry?.id || `user-import-${Date.now()}-${index}`,
          name: String(entry?.name || `Imported ${index + 1}`).slice(0, 64),
          colors,
        };
      })
      .filter(Boolean)
      .slice(0, 64);

    return {
      userPalettes: normalized,
      selectedLibraryPaletteId: normalized.some((p) => p.id === s.selectedLibraryPaletteId)
        ? s.selectedLibraryPaletteId
        : null,
    };
  }),

  removeUserPalette: (paletteId) => set((s) => ({
    userPalettes: s.userPalettes.filter((entry) => entry.id !== paletteId),
    selectedLibraryPaletteId: s.selectedLibraryPaletteId === paletteId ? null : s.selectedLibraryPaletteId,
  })),

  resetPalette: () => set(manualPaletteChange(() => {
    return {
      ...DEFAULT_PALETTE_SETTINGS,
      colors: makeDefaultPalette(),
      isGeneratingPalette: false,
    };
  })),
}), createPersistOptions({
  name: 'dither-dot:palette',
  version: 1,
  schema: PALETTE_PERSIST_SCHEMA,
  sanitize: sanitizePersistedPalette,
  onRehydrateStorage: () => (state) => {
    syncUidWithColors(state?.colors || []);
  },
})));

export default usePaletteStore;
