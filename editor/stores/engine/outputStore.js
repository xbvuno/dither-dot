import { create } from 'zustand';

/** Snapshot used when the engine has rendered nothing yet (or was reset). */
export const EMPTY_RENDER_SNAPSHOT = Object.freeze({ uniqueColors: 0, originalUniqueColors: 0 });
const EMPTY_OUTPUT_SIZE = Object.freeze({ width: 0, height: 0 });

/**
 * What the engine last produced, for the UI and for export.
 *
 * - outputCanvas: the engine's output canvas. The engine redraws it in place on
 *   every render, so the store only changes when the canvas reference or its
 *   size changes, never on a plain redraw.
 * - outputSize: { width, height } of that canvas (0 x 0 when there is none).
 *   The object keeps its identity until the size changes.
 * - paletteReference: pixels of the processed image before dithering, used for
 *   palette extraction, the histogram and the pre-dithering preview.
 * - renderSnapshot: { uniqueColors, originalUniqueColors } of the last render.
 */
const useOutputStore = create((set, get) => ({
  outputCanvas: null,
  outputSize: EMPTY_OUTPUT_SIZE,
  paletteReference: null,
  renderSnapshot: EMPTY_RENDER_SNAPSHOT,

  setOutputCanvas: (canvas) => {
    const outputCanvas = canvas ?? null;
    const width = outputCanvas?.width || 0;
    const height = outputCanvas?.height || 0;
    const { outputCanvas: prevCanvas, outputSize: prevSize } = get();
    const sizeChanged = width !== prevSize.width || height !== prevSize.height;
    if (outputCanvas === prevCanvas && !sizeChanged) return;
    set({
      outputCanvas,
      outputSize: sizeChanged ? (width || height ? { width, height } : EMPTY_OUTPUT_SIZE) : prevSize,
    });
  },

  setPaletteReference: (reference) => {
    const paletteReference = reference ?? null;
    if (paletteReference === get().paletteReference) return;
    set({ paletteReference });
  },

  setRenderSnapshot: (snapshot) => {
    const renderSnapshot = snapshot ?? EMPTY_RENDER_SNAPSHOT;
    if (renderSnapshot === get().renderSnapshot) return;
    set({ renderSnapshot });
  },
}));

export const useOutputCanvas = () => useOutputStore((s) => s.outputCanvas);
export const useOutputSize = () => useOutputStore((s) => s.outputSize);
export const usePaletteReference = () => useOutputStore((s) => s.paletteReference);
export const useRenderSnapshot = () => useOutputStore((s) => s.renderSnapshot);

/** Subscribes `listener(value)` to one field; it runs only when that field's reference changes. */
export function subscribeOutputField(key, listener) {
  return useOutputStore.subscribe((state, prev) => {
    if (state[key] !== prev[key]) listener(state[key]);
  });
}

export default useOutputStore;
