import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { TEMPLATES } from '../../constants/templates';
import usePaletteStore from './paletteStore';
import useDitherStore from '../engine/ditherStore';
import useParamsStore from './paramsStore';
import usePinnedStore from '../ui/pinnedStore';
import usePageStore, { PAGE } from '../ui/pageStore';
import { notify } from '../ui/popupStore';
import { normalizeTemplate } from '../../utils/templateSchema';
import { createPersistOptions, nullable } from '../persistUtils';

let isApplyingTemplate = false;
// Pending debounced LAST USED snapshot (see onParameterModified below).
let lastUsedTimer = null;

export function buildCurrentTemplate() {
  const paramsState = useParamsStore.getState();
  const ditherState = useDitherStore.getState();
  const paletteState = usePaletteStore.getState();
  const pinnedState = usePinnedStore.getState();

  const colors = Array.isArray(paletteState.colors)
    ? paletteState.colors
        .map((c) => (typeof c === 'string' ? c : c?.hex))
        .filter((hex) => typeof hex === 'string' && hex.length > 0)
    : [];

  return {
    id: 'current',
    name: 'LAST USED',
    author: 'you',
    palette: {
      id: paletteState.selectedLibraryPaletteId || null,
      name: paletteState.name || 'Current',
      extractMethod: paletteState.method !== 'custom' ? paletteState.method : null,
      colors,
      colorCount: paletteState.colorCount || (colors.length || 8),
    },
    dither: {
      enabled: ditherState.enabled ?? true,
      method: ditherState.method,
      amount: ditherState.amount,
      matrixScale: ditherState.matrixScale,
      seed: ditherState.seed,
    },
    params: {
      gamma: paramsState.gamma ?? 1.0,
      blacks: paramsState.blacks ?? 0.0,
      whites: paramsState.whites ?? 0.0,
      contrast: paramsState.contrast ?? 0.0,
      saturation: paramsState.saturation ?? 1.0,
      hue: paramsState.hue ?? 0.0,
      noiseEnabled: paramsState.noiseEnabled ?? false,
      noiseCoverage: paramsState.noiseCoverage ?? 0,
      noiseIntensity: paramsState.noiseIntensity ?? 0,
      noiseSaturation: paramsState.noiseSaturation ?? 0,
      blurEnabled: paramsState.blurEnabled ?? false,
      blurStrength: paramsState.blurStrength ?? 0,
      edgeStrength: paramsState.edgeStrength ?? 0,
      passes: paramsState.passes ?? 1,
    },
    pinnedIds: Array.isArray(pinnedState.pinnedIds) ? [...pinnedState.pinnedIds] : [],
  };
}

const useTemplateStore = create(
  persist(
    (set, get) => ({
      selectedTemplateId: 'default',
      templates: TEMPLATES,
      currentTemplate: null,

      setSelectedTemplateId: (id) => set({ selectedTemplateId: id }),

      snapshotCurrentTemplate: () => {
        const current = buildCurrentTemplate();
        set({ currentTemplate: current });
        return current;
      },

      setCurrentTemplate: (current) =>
        set({
          currentTemplate: current,
        }),

      /**
       * Applies a template (built-in id, 'current', or a raw object such as
       * pasted JSON). Input is validated first, so a malformed template is
       * rejected as a whole instead of being half-applied.
       * Returns true when the template was applied.
       */
      applyTemplate: (templateOrId, { includePinned = true } = {}) => {
        const state = get();
        let template = null;
        let nextSelection = null;
        let nextCurrent;

        if (templateOrId && typeof templateOrId === 'object') {
          const normalized = normalizeTemplate(templateOrId);
          if (normalized) {
            template = { ...normalized, id: 'current', name: 'LAST USED', author: 'you' };
            nextCurrent = template;
          }
          nextSelection = 'current';
        } else if (templateOrId === 'current' || templateOrId === 'custom') {
          template = normalizeTemplate(state.currentTemplate || buildCurrentTemplate());
          nextSelection = 'current';
        } else {
          const builtin = TEMPLATES.find((t) => t.id === templateOrId) || TEMPLATES[0];
          template = normalizeTemplate(builtin);
          nextSelection = builtin.id;
        }

        if (!template) {
          notify('This template is not valid and was not applied.', 'error');
          return false;
        }

        cancelPendingLastUsedUpdate();
        isApplyingTemplate = true;
        try {
          set({
            selectedTemplateId: nextSelection,
            ...(nextCurrent ? { currentTemplate: nextCurrent } : {}),
          });

          // Apply Palette
          const paletteState = usePaletteStore.getState();
          if (template.palette?.extractMethod) {
            const defaultPlaceholderColors = [
              '#1a1a2e', '#16213e', '#0f3460', '#533483',
              '#e94560', '#f5a623', '#f8e71c', '#7ed321',
            ].map((hex, i) => ({ id: i + 1, hex, locked: false, hidden: false }));

            usePaletteStore.setState({
              method: template.palette.extractMethod,
              colorCount: template.palette.colorCount || 8,
              selectedLibraryPaletteId: null,
              lastAppliedPalette: null,
              customPaletteName: template.name || 'DEFAULT',
              ...(template.id === 'default' ? { colors: defaultPlaceholderColors } : {}),
            });
            paletteState.generatePalette?.();
          } else if (template.id === 'current' && template.palette?.colors && template.palette.colors.length) {
            paletteState.applyPaletteByHexes?.(template.palette.colors, template.palette.name || 'LAST USED');
          } else if (template.palette?.id?.startsWith('builtin-') && template.id !== 'current') {
            paletteState.applyLibraryPaletteById?.(template.palette.id);
          } else if (template.palette?.colors && template.palette.colors.length) {
            paletteState.applyPaletteByHexes?.(template.palette.colors, template.palette.name || 'Palette');
          }

          // Apply Dither Settings
          if (template.dither) {
            useDitherStore.setState({
              enabled: template.dither.enabled ?? true,
              method: template.dither.method,
              amount: template.dither.amount,
              matrixScale: template.dither.matrixScale,
              seed: template.dither.seed,
            });
          }

          // Apply Image Adjustment Parameters (normalized: known keys only)
          if (template.params) {
            useParamsStore.setState(template.params);
          }

          // Apply Pinned Controls
          if (includePinned && Array.isArray(template.pinnedIds)) {
            usePinnedStore.getState().setPinnedIds(template.pinnedIds);
          }
          return true;
        } catch (error) {
          console.error('[templateStore] applyTemplate failed:', error);
          notify('Could not apply this template.', 'error');
          return false;
        } finally {
          setTimeout(() => {
            isApplyingTemplate = false;
          }, 50);
        }
      },
    }),
    createPersistOptions({
      name: 'dither-dot:template',
      version: 1,
      schema: {
        // A malformed LAST USED template is dropped (it is rebuilt from the
        // live stores on startup).
        currentTemplate: nullable((v) => normalizeTemplate(v) ?? undefined),
      },
    })
  )
);

let hasInitializedStartupTemplate = false;

export function initTemplateStoreOnStartup() {
  if (hasInitializedStartupTemplate) return;
  hasInitializedStartupTemplate = true;

  const state = useTemplateStore.getState();

  // Snapshot current rehydrated state as LAST USED
  // If currentTemplate was already saved in localStorage, ensure its name is 'LAST USED'
  const persistedCurrent = normalizeTemplate(state.currentTemplate);
  const current = persistedCurrent || buildCurrentTemplate();
  const lastUsed = {
    ...current,
    id: 'current',
    name: 'LAST USED',
    author: 'you',
  };

  useTemplateStore.setState({
    currentTemplate: lastUsed,
    selectedTemplateId: 'default',
  });

  // Every session starts from DEFAULT (the previous one stays available as
  // LAST USED). Pinned controls are a UI preference, not part of the look,
  // so they are kept across reloads.
  useTemplateStore.getState().applyTemplate('default', { includePinned: false });
}

// Automatically initialize on startup
initTemplateStoreOnStartup();

/* ---------------------------------- */
/* LAST USED TRACKING                 */
/* ---------------------------------- */

const LAST_USED_DEBOUNCE_MS = 250;

// Only these fields end up in a template (see buildCurrentTemplate); changes
// to anything else (generation flags, UI prefs, user library...) are ignored.
const TEMPLATE_PARAM_KEYS = [
  'gamma', 'blacks', 'whites', 'contrast', 'saturation', 'hue',
  'noiseEnabled', 'noiseCoverage', 'noiseIntensity', 'noiseSaturation',
  'blurEnabled', 'blurStrength', 'edgeStrength', 'passes',
];
const TEMPLATE_DITHER_KEYS = ['enabled', 'method', 'amount', 'matrixScale', 'seed'];
const TEMPLATE_PALETTE_KEYS = ['colors', 'method', 'colorCount', 'selectedLibraryPaletteId', 'name'];
const TEMPLATE_PINNED_KEYS = ['pinnedIds'];

function cancelPendingLastUsedUpdate() {
  if (lastUsedTimer !== null) {
    clearTimeout(lastUsedTimer);
    lastUsedTimer = null;
  }
}

function canRecordLastUsed() {
  return !isApplyingTemplate && usePageStore.getState().currentPage !== PAGE.IMPORT;
}

function flushLastUsedUpdate() {
  lastUsedTimer = null;
  if (!canRecordLastUsed()) return;
  useTemplateStore.setState({ currentTemplate: buildCurrentTemplate() });
}

function onParameterModified() {
  if (!canRecordLastUsed()) return;
  if (usePaletteStore.getState().isAutoExtracting) return;

  // The selection flips to LAST USED right away (cheap, only once); the
  // snapshot itself is rebuilt and persisted once the edits settle.
  if (useTemplateStore.getState().selectedTemplateId !== 'current') {
    useTemplateStore.setState({ selectedTemplateId: 'current' });
  }
  cancelPendingLastUsedUpdate();
  lastUsedTimer = setTimeout(flushLastUsedUpdate, LAST_USED_DEBOUNCE_MS);
}

function watchTemplateFields(store, keys) {
  store.subscribe((state, prev) => {
    if (keys.some((key) => state[key] !== prev?.[key])) onParameterModified();
  });
}

watchTemplateFields(useParamsStore, TEMPLATE_PARAM_KEYS);
watchTemplateFields(useDitherStore, TEMPLATE_DITHER_KEYS);
watchTemplateFields(usePaletteStore, TEMPLATE_PALETTE_KEYS);
watchTemplateFields(usePinnedStore, TEMPLATE_PINNED_KEYS);

// Don't lose the last edits when the tab is closed inside the debounce window.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (lastUsedTimer !== null) {
      cancelPendingLastUsedUpdate();
      flushLastUsedUpdate();
    }
  });
}

export default useTemplateStore;

