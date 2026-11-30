import { describe, it, expect, beforeEach } from 'vitest';
import useGifStore from './gifStore';

const frame = (delay = 100) => ({ width: 1, height: 1, pixels: new Uint8ClampedArray(4), delay });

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
});
