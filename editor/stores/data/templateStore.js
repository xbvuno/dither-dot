import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { TEMPLATES } from '../../constants/templates';
import usePaletteStore from './paletteStore';
import useDitherStore from '../engine/ditherStore';
import useParamsStore from './paramsStore';
import usePinnedStore from '../ui/pinnedStore';
import { notify } from '../ui/popupStore';
import { normalizeTemplate } from '../../utils/templateSchema';
import { createPersistOptions, nullable } from '../persistUtils';

/**
 * Template state and pure actions. The LAST USED tracking (watching the
 * params / dither / palette / pinned stores and persisting the snapshot) is
 * a workflow owned by services/templateService.js.
 */

// True while applyTemplate writes to the other stores (and briefly after),
// so the edits it causes are not recorded as user changes.
let applyingTemplate = false;
// Bumped by every applyTemplate: a LAST USED update scheduled before an
// apply is stale (templateService drops it).
let applyCount = 0;

export function isApplyingTemplate() {
  return applyingTemplate;
}

export function getTemplateApplyCount() {
  return applyCount;
}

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

        applyCount += 1;
        applyingTemplate = true;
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
            applyingTemplate = false;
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

/** Startup state (idempotent): called by templateService.start(). */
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

export default useTemplateStore;
