import { describe, it, expect, beforeEach } from 'vitest';
import useGifStore, { getFrameStatus, getRenderedFrame, countRenderedFrames } from './gifStore';
import frameRenderCache from './frameRenderCache';
import usePopupStore from '../ui/popupStore';

const frame = (delay = 100, size = 1) => ({ width: size, height: size, pixels: new Uint8ClampedArray(4 * size * size), delay });

const get = () => useGifStore.getState();
const origins = () => get().frames.map((f) => f.originId);

/** Marks every frame rendered so the render caches have entries to realign. */
const renderAll = () => {
  get().frames.forEach((f) => {
    get().markFrameRendered(f.originId, `thumb-${f.originId}`, { width: 1, height: 1, pixels: new Uint8ClampedArray(4), tag: f.originId });
  });
};

/**
 * Render data is keyed by origin: every frame's status, thumbnail and cached
 * pixels must belong to its own origin, and nothing is kept for origins that
 * no frame or clipboard entry references.
 */
const expectAligned = () => {
  const state = get();
  const { frames, renderStatus, thumbnails, currentFrameIndex, selectedFrameIndices, clipboardFrames } = state;
  expect(currentFrameIndex).toBeGreaterThanOrEqual(0);
  expect(currentFrameIndex).toBeLessThan(Math.max(1, frames.length));
  selectedFrameIndices.forEach((i) => {
    expect(Number.isInteger(i)).toBe(true);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(frames.length);
  });
  frames.forEach((f, idx) => {
    if (getFrameStatus(state, idx) === 'done') {
      expect(getRenderedFrame(state, idx).tag).toBe(f.originId);
      expect(thumbnails[f.originId]).toBe(`thumb-${f.originId}`);
    } else {
      expect(getRenderedFrame(state, idx)).toBeUndefined();
    }
  });
  const referenced = new Set([...frames, ...clipboardFrames].map((f) => f.originId));
  Object.keys(renderStatus).forEach((key) => expect(referenced.has(key)).toBe(true));
  Object.keys(thumbnails).forEach((key) => expect(referenced.has(key)).toBe(true));
  expect(frameRenderCache.size).toBeLessThanOrEqual(referenced.size);
  expect(new Set(frames.map((f) => f.id)).size).toBe(frames.length);
};

const allDone = () => get().frames.every((_, idx) => getFrameStatus(get(), idx) === 'done');

describe('gifStore', () => {
  beforeEach(() => {
    useGifStore.getState().clearFrames();
    useGifStore.getState().setFrames([frame(70), frame(70), frame(70), frame(70)]);
  });

  it('editing the delay of selected frames leaves the current frame alone', () => {
    const store = useGifStore.getState();
    store.setCurrentFrameIndex(0);
    store.setSelectedFrameIndices([2, 3]);
    store.setPlaybackDelay(250);

    const { frames, playbackDelay } = useGifStore.getState();
    expect(frames.map((f) => f.delay)).toEqual([70, 70, 250, 250]);
    expect(playbackDelay).toBe(70);
  });

  it('ignores frame edits while exporting', () => {
    const store = useGifStore.getState();
    store.setExporting(true);
    const before = useGifStore.getState().frames;

    store.deleteFrames([0]);
    store.duplicateFrames([1]);
    store.setPlaybackDelay(500);
    expect(useGifStore.getState().frames).toBe(before);

    store.setExporting(false);
    store.deleteFrames([0]);
    expect(useGifStore.getState().frames).toHaveLength(3);
  });

  it('bumps the render generation when frames become stale', () => {
    const first = useGifStore.getState().renderGeneration;
    useGifStore.getState().markAllPending();
    const second = useGifStore.getState().renderGeneration;
    useGifStore.getState().clearFrames();
    const third = useGifStore.getState().renderGeneration;
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
  });

  it('drops invalid and duplicate selection indices', () => {
    get().setSelectedFrameIndices([3, 1, 1, 9, -1, 2.5, 'x']);
    expect(get().selectedFrameIndices).toEqual([1, 3]);
    get().setSelectedFrameIndices(null);
    expect(get().selectedFrameIndices).toEqual([]);
  });

  it('duplicates the selection after its last frame and keeps caches aligned', () => {
    renderAll();
    const [a, b, c, d] = origins();
    get().duplicateFrames([2, 0, 2]);
    expect(origins()).toEqual([a, b, c, a, c, d]);
    expect(get().selectedFrameIndices).toEqual([3, 4]);
    expect(get().currentFrameIndex).toBe(3);
    expect(allDone()).toBe(true);
    expectAligned();
  });

  it('deletes a selection spanning the current frame and moves to the next survivor', () => {
    renderAll();
    const [a, , , d] = origins();
    get().setCurrentFrameIndex(2);
    get().deleteFrames([1, 2]);
    expect(origins()).toEqual([a, d]);
    expect(get().currentFrameIndex).toBe(1);
    expect(get().selectedFrameIndices).toEqual([1]);
    expectAligned();
  });

  it('keeps the current frame when frames before it are deleted', () => {
    const current = origins()[3];
    get().setCurrentFrameIndex(3);
    get().deleteFrames([0, 1]);
    expect(get().frames[get().currentFrameIndex].originId).toBe(current);
    expectAligned();
  });

  it('deleting the last frames while on the last frame clamps the current frame', () => {
    get().setCurrentFrameIndex(3);
    get().deleteFrames([2, 3]);
    expect(get().currentFrameIndex).toBe(1);
    expectAligned();
  });

  it('deleting every frame keeps the first one', () => {
    renderAll();
    const first = origins()[0];
    get().setCurrentFrameIndex(2);
    get().deleteFrames([0, 1, 2, 3]);
    expect(origins()).toEqual([first]);
    expect(get().currentFrameIndex).toBe(0);
    expectAligned();
    get().deleteFrames([0]);
    expect(origins()).toEqual([first]);
  });

  it('drops caches of deleted origins and keeps the rendering state of survivors', () => {
    const [a, b] = origins();
    get().markFrameRendered(a, 'thumb-' + a, { width: 1, height: 1, pixels: new Uint8ClampedArray(4), tag: a });
    get().markFrameRendering(b);
    get().deleteFrames([0]);
    expect(frameRenderCache.get(a)).toBeUndefined();
    expect(getFrameStatus(get(), 0)).toBe('rendering');
    expectAligned();
  });

  it('cut moves frames to the clipboard and keeps their render cache', () => {
    renderAll();
    const [a, b, c, d] = origins();
    get().cutFrames([1, 2]);
    expect(origins()).toEqual([a, d]);
    expect(get().clipboardFrames.map((f) => f.originId)).toEqual([b, c]);
    expect(frameRenderCache.get(b)).toBeDefined();
    expectAligned();

    expect(get().pasteFrames(0, 'after')).toBe(true);
    expect(origins()).toEqual([a, b, c, d]);
    expect(allDone()).toBe(true);
    expect(get().selectedFrameIndices).toEqual([1, 2]);
    expect(get().currentFrameIndex).toBe(1);
    expectAligned();
  });

  it('copy and paste before inserts new instances that share the origin', () => {
    const [a, b, c, d] = origins();
    get().copyFrames([3, 3]);
    get().pasteFrames(0, 'before');
    expect(origins()).toEqual([d, a, b, c, d]);
    expect(get().frames[0].id).not.toBe(get().frames[4].id);
    expect(get().selectedFrameIndices).toEqual([0]);
    expectAligned();
  });

  it('pastes frames copied from another source of the same size', () => {
    get().copyFrames([0, 1]);
    get().setFrames([frame(40), frame(40)]);
    expect(get().pasteFrames(1, 'after')).toBe(true);
    expect(get().frames).toHaveLength(4);
    expectAligned();
  });

  it('rejects pasting frames of a different size with a notice', () => {
    get().copyFrames([0]);
    get().setFrames([frame(40, 2), frame(40, 2)]);
    const before = get().frames;
    expect(get().pasteFrames(0, 'after')).toBe(false);
    expect(get().frames).toBe(before);
    expect(usePopupStore.getState().visible).toBe(true);
    expect(usePopupStore.getState().message).toMatch(/1x1.*2x2/);
    usePopupStore.getState().hidePopup();
  });

  it('paste with an empty clipboard or while exporting does nothing', () => {
    const before = get().frames;
    expect(get().pasteFrames(0)).toBe(false);
    get().copyFrames([0]);
    get().setExporting(true);
    get().pasteFrames(0);
    get().cutFrames([1]);
    expect(get().frames).toBe(before);
    get().setExporting(false);
  });

  it('edits keep playbackDelay in sync with the new current frame', () => {
    get().setFrames([frame(50), frame(60), frame(70), frame(80)]);
    get().setCurrentFrameIndex(1);
    get().deleteFrames([1]);
    expect(get().playbackDelay).toBe(70);
    get().duplicateFrames([0]);
    expect(get().playbackDelay).toBe(50);
  });

  it('handles hundreds of frames quickly', () => {
    get().setFrames(Array.from({ length: 800 }, () => frame(50)));
    renderAll();
    const all = get().frames.map((_, i) => i);
    const start = performance.now();
    get().setSelectedFrameIndices(all);
    get().duplicateFrames(all);
    get().copyFrames(all);
    get().pasteFrames(0, 'after');
    get().deleteFrames(get().frames.map((_, i) => i).filter((i) => i % 2 === 0));
    expect(performance.now() - start).toBeLessThan(1000);
    expect(get().frames).toHaveLength(1200);
    expectAligned();
  });

  it('duplicates share the render of their origin without re-rendering', () => {
    renderAll();
    get().duplicateFrames([0]);
    expect(getFrameStatus(get(), 1)).toBe('done');
    expect(getRenderedFrame(get(), 1)).toBe(getRenderedFrame(get(), 0));
    expect(countRenderedFrames(get())).toBe(5);
  });

  it('never marks a frame done without pixels', () => {
    const [a] = origins();
    get().markFrameRendered(a, 'thumb-only', null);
    expect(getFrameStatus(get(), 0)).toBe('pending');
    expect(get().thumbnails[a]).toBe('thumb-only');
  });

  it('markAllPending and setFrames drop every cached render', () => {
    renderAll();
    expect(frameRenderCache.size).toBe(4);
    get().markAllPending();
    expect(frameRenderCache.size).toBe(0);
    expect(countRenderedFrames(get())).toBe(0);
    renderAll();
    get().setFrames([frame(10), frame(10)]);
    expect(frameRenderCache.size).toBe(0);
  });
});
