let _paletteReference = null;
const _paletteReferenceListeners = new Set();
let _renderSnapshot = { uniqueColors: 0, originalUniqueColors: 0 };
const _renderSnapshotListeners = new Set();
let _outputCanvas = null;




export function registerPaletteReference(reference) {
  _paletteReference = reference;
  for (const listener of _paletteReferenceListeners) {
    listener(_paletteReference);
  }
}

export function getPaletteReference() {
  return _paletteReference;
}

export function subscribePaletteReference(listener) {
  _paletteReferenceListeners.add(listener);
  return () => _paletteReferenceListeners.delete(listener);
}

export function registerRenderSnapshot(snapshot) {
  _renderSnapshot = snapshot ?? { uniqueColors: 0, originalUniqueColors: 0 };

  for (const listener of _renderSnapshotListeners) {
    listener(_renderSnapshot);
  }
}

export function getRenderSnapshot() {
  return _renderSnapshot;
}

export function subscribeRenderSnapshot(listener) {
  _renderSnapshotListeners.add(listener);
  return () => {
    _renderSnapshotListeners.delete(listener);
  };
}

let _outputSize = { width: 0, height: 0 };
const _outputListeners = new Set();

/** Called by the engine after each output update; listeners hear only canvas or size changes. */
export function registerOutputCanvas(canvas) {
  _outputCanvas = canvas ?? null;
  const width = _outputCanvas?.width || 0;
  const height = _outputCanvas?.height || 0;
  if (width === _outputSize.width && height === _outputSize.height) return;
  _outputSize = { width, height };
  for (const listener of _outputListeners) listener();
}

export function getOutputCanvas() {
  return _outputCanvas;
}

/** Stable { width, height } of the output (0 x 0 when there is none), for useSyncExternalStore. */
export function getOutputSize() {
  return _outputSize;
}

export function subscribeOutputSize(listener) {
  _outputListeners.add(listener);
  return () => {
    _outputListeners.delete(listener);
  };
}
