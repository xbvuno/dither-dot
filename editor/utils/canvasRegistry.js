// Imperative API over the output store, kept for the engine and for non-React
// callers. React code should prefer the hooks (useOutputSize,
// usePaletteReference, useRenderSnapshot, useOutputCanvas), which re-render on change.
import useOutputStore, { subscribeOutputField } from '../stores/engine/outputStore';

export {
  useOutputCanvas,
  useOutputSize,
  usePaletteReference,
  useRenderSnapshot,
} from '../stores/engine/outputStore';

export function registerPaletteReference(reference) {
  useOutputStore.getState().setPaletteReference(reference);
}

export function getPaletteReference() {
  return useOutputStore.getState().paletteReference;
}

/** `listener(reference)` runs when the palette reference changes. */
export function subscribePaletteReference(listener) {
  return subscribeOutputField('paletteReference', listener);
}

export function registerRenderSnapshot(snapshot) {
  useOutputStore.getState().setRenderSnapshot(snapshot);
}

export function getRenderSnapshot() {
  return useOutputStore.getState().renderSnapshot;
}

/** `listener(snapshot)` runs when the render snapshot changes. */
export function subscribeRenderSnapshot(listener) {
  return subscribeOutputField('renderSnapshot', listener);
}

/** Called by the engine after each output update; the store changes only when the canvas or its size changes. */
export function registerOutputCanvas(canvas) {
  useOutputStore.getState().setOutputCanvas(canvas);
}

export function getOutputCanvas() {
  return useOutputStore.getState().outputCanvas;
}

/** Stable { width, height } of the output (0 x 0 when there is none), for useSyncExternalStore. */
export function getOutputSize() {
  return useOutputStore.getState().outputSize;
}

/** `listener()` runs when the output size changes. */
export function subscribeOutputSize(listener) {
  return subscribeOutputField('outputSize', () => listener());
}
