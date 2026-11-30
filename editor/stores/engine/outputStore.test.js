import { describe, it, expect, vi, beforeEach } from 'vitest';
import useOutputStore, { EMPTY_RENDER_SNAPSHOT } from './outputStore';
import {
  registerOutputCanvas,
  getOutputCanvas,
  getOutputSize,
  subscribeOutputSize,
  registerPaletteReference,
  getPaletteReference,
  subscribePaletteReference,
  registerRenderSnapshot,
  getRenderSnapshot,
  subscribeRenderSnapshot,
} from '../../utils/canvasRegistry';

const fakeCanvas = (width, height) => ({ width, height });

describe('outputStore', () => {
  beforeEach(() => {
    registerOutputCanvas(null);
    registerPaletteReference(null);
    registerRenderSnapshot(null);
  });

  it('notifies the store only when the canvas reference or its size changes', () => {
    const listener = vi.fn();
    const unsubscribe = useOutputStore.subscribe(listener);
    const canvas = fakeCanvas(10, 20);

    registerOutputCanvas(canvas);
    expect(listener).toHaveBeenCalledTimes(1);

    // Redraw in place: same reference, same size.
    registerOutputCanvas(canvas);
    registerOutputCanvas(canvas);
    expect(listener).toHaveBeenCalledTimes(1);

    // Same size, new reference.
    registerOutputCanvas(fakeCanvas(10, 20));
    expect(listener).toHaveBeenCalledTimes(2);

    // Canvas resized in place.
    const current = getOutputCanvas();
    current.width = 30;
    registerOutputCanvas(current);
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it('keeps the outputSize identity until the size changes', () => {
    const sizeListener = vi.fn();
    const unsubscribe = subscribeOutputSize(sizeListener);

    registerOutputCanvas(fakeCanvas(10, 20));
    const size = getOutputSize();
    expect(size).toEqual({ width: 10, height: 20 });
    expect(sizeListener).toHaveBeenCalledTimes(1);

    registerOutputCanvas(fakeCanvas(10, 20));
    expect(getOutputSize()).toBe(size);
    expect(sizeListener).toHaveBeenCalledTimes(1);

    registerOutputCanvas(fakeCanvas(11, 20));
    expect(getOutputSize()).not.toBe(size);
    expect(getOutputSize()).toEqual({ width: 11, height: 20 });
    expect(sizeListener).toHaveBeenCalledTimes(2);

    registerOutputCanvas(null);
    expect(getOutputCanvas()).toBe(null);
    expect(getOutputSize()).toEqual({ width: 0, height: 0 });
    expect(sizeListener).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it('wrappers read and write the store', () => {
    const canvas = fakeCanvas(4, 5);
    registerOutputCanvas(canvas);
    expect(getOutputCanvas()).toBe(useOutputStore.getState().outputCanvas);
    expect(getOutputCanvas()).toBe(canvas);
    expect(getOutputSize()).toBe(useOutputStore.getState().outputSize);

    const reference = { pixels: new Uint8ClampedArray(4), width: 1, height: 1 };
    registerPaletteReference(reference);
    expect(getPaletteReference()).toBe(reference);
    expect(useOutputStore.getState().paletteReference).toBe(reference);

    const snapshot = { uniqueColors: 3, originalUniqueColors: 9 };
    registerRenderSnapshot(snapshot);
    expect(getRenderSnapshot()).toBe(snapshot);
    expect(useOutputStore.getState().renderSnapshot).toBe(snapshot);

    registerRenderSnapshot(null);
    expect(getRenderSnapshot()).toBe(EMPTY_RENDER_SNAPSHOT);
  });

  it('palette reference and render snapshot listeners receive the new value and can unsubscribe', () => {
    const onReference = vi.fn();
    const onSnapshot = vi.fn();
    const offReference = subscribePaletteReference(onReference);
    const offSnapshot = subscribeRenderSnapshot(onSnapshot);

    const reference = { pixels: new Uint8ClampedArray(4) };
    registerPaletteReference(reference);
    expect(onReference).toHaveBeenCalledWith(reference);
    expect(onSnapshot).not.toHaveBeenCalled();

    const snapshot = { uniqueColors: 2, originalUniqueColors: 5 };
    registerRenderSnapshot(snapshot);
    expect(onSnapshot).toHaveBeenCalledWith(snapshot);
    expect(onReference).toHaveBeenCalledTimes(1);

    // Unrelated changes do not reach these listeners.
    registerOutputCanvas(fakeCanvas(1, 1));
    expect(onReference).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);

    offReference();
    offSnapshot();
    registerPaletteReference({ pixels: new Uint8ClampedArray(4) });
    registerRenderSnapshot({ uniqueColors: 1, originalUniqueColors: 1 });
    expect(onReference).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
  });
});
