import { describe, it, expect, beforeEach, vi } from 'vitest';

/*
 * Integration tests for mediaService: real stores (image, gif, task, popup,
 * gallery), fake decoder / fetch / FileReader. They check the request rules:
 * a superseded load never writes, every task is closed, failures are notified.
 */

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

globalThis.FileReader = class {
  readAsDataURL(blob) {
    queueMicrotask(() => {
      this.result = `data:${blob.type || 'application/octet-stream'};tag=${blob.tag ?? ''}`;
      this.onload?.();
    });
  }
};

/** Decodes resolve only when the test says so, to interleave requests. */
const pendingDecodes = [];
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

vi.mock('../utils/gifDecodeUtils', () => ({
  decodeGifWithWorker: vi.fn((blob) => {
    const d = deferred();
    pendingDecodes.push({ blob, ...d });
    return d.promise;
  }),
  rgbaFrameToPngBlob: vi.fn(async (frame) => ({ type: 'image/png', tag: frame.tag })),
}));

const gifBlob = (tag) => ({ type: 'image/gif', tag });
const decoded = (tag, count = 2) => ({
  frames: Array.from({ length: count }, () => ({ width: 1, height: 1, pixels: new Uint8ClampedArray(4), delay: 50, tag })),
  loop: 0,
});

globalThis.fetch = vi.fn(async (src) => ({ ok: true, status: 200, blob: async () => gifBlob(src) }));

const media = await import('./mediaService');
const { default: useImageStore } = await import('../stores/media/imageStore');
const { default: useGifStore } = await import('../stores/media/gifStore');
const { default: useTaskStore } = await import('../stores/ui/taskStore');
const { default: usePopupStore } = await import('../stores/ui/popupStore');

const flush = () => new Promise((r) => setTimeout(r, 0));
const openTasks = () => Object.keys(useTaskStore.getState().tasks).length;
const source = () => useImageStore.getState().sourceName;

describe('mediaService', () => {
  beforeEach(() => {
    pendingDecodes.length = 0;
    useGifStore.getState().clearFrames();
    useImageStore.getState().setSource('data:still', 'START', 'preset');
    usePopupStore.getState().hidePopup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('commits an animated preset once its decode finishes and closes every task', async () => {
    const result = media.selectPreset({ src: '/a.gif', name: 'A' });
    await flush();
    expect(openTasks()).toBeGreaterThan(0);
    pendingDecodes[0].resolve(decoded('a', 3));
    expect(await result).toEqual({ status: 'done' });
    expect(source()).toBe('A');
    expect(useGifStore.getState().frames).toHaveLength(3);
    expect(useGifStore.getState().playing).toBe(true);
    expect(openTasks()).toBe(0);
  });

  it('a still selected while a GIF decodes supersedes it: the GIF never writes', async () => {
    const gif = media.selectPreset({ src: '/slow.gif', name: 'SLOW' });
    await flush();
    await media.selectPreset({ src: '/b.png', name: 'B' });
    expect(source()).toBe('B');
    expect(openTasks()).toBe(0);

    pendingDecodes[0].resolve(decoded('slow'));
    expect(await gif).toEqual({ status: 'superseded' });
    expect(source()).toBe('B');
    expect(useGifStore.getState().frames).toHaveLength(0);
    expect(usePopupStore.getState().visible).toBe(false);
  });

  it('of two overlapping GIF loads only the newest commits, whatever finishes first', async () => {
    const first = media.selectPreset({ src: '/one.gif', name: 'ONE' });
    await flush();
    const second = media.selectPreset({ src: '/two.gif', name: 'TWO' });
    await flush();
    expect(pendingDecodes).toHaveLength(2);

    pendingDecodes[1].resolve(decoded('two', 4));
    expect(await second).toEqual({ status: 'done' });
    pendingDecodes[0].resolve(decoded('one', 2));
    expect(await first).toEqual({ status: 'superseded' });

    expect(source()).toBe('TWO');
    expect(useGifStore.getState().frames).toHaveLength(4);
    expect(openTasks()).toBe(0);
  });

  it('a failed decode is reported, closes its tasks and leaves the source alone', async () => {
    const result = media.selectPreset({ src: '/bad.gif', name: 'BAD' });
    await flush();
    pendingDecodes[0].reject(new Error('Corrupted GIF.'));
    expect((await result).status).toBe('error');
    expect(source()).toBe('START');
    expect(openTasks()).toBe(0);
    expect(usePopupStore.getState().visible).toBe(true);
    expect(usePopupStore.getState().message).toBe('Corrupted GIF.');
  });

  it('a GIF with no frames is an error, not an empty animation', async () => {
    const result = media.selectPreset({ src: '/empty.gif', name: 'EMPTY' });
    await flush();
    pendingDecodes[0].resolve({ frames: [], loop: 0 });
    expect((await result).status).toBe('error');
    expect(usePopupStore.getState().message).toMatch(/no frames/);
    expect(source()).toBe('START');
  });

  it('an HTTP failure while fetching a preset is reported', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 404 });
    const result = await media.selectPreset({ src: '/missing.gif', name: 'MISSING' });
    expect(result.status).toBe('error');
    expect(usePopupStore.getState().message).toMatch(/HTTP 404/);
    expect(openTasks()).toBe(0);
  });

  it('cancelPendingLoads hides the spinner at once and drops the late result', async () => {
    const result = media.selectPreset({ src: '/c.gif', name: 'C' });
    await flush();
    expect(openTasks()).toBeGreaterThan(0);
    media.cancelPendingLoads();
    expect(openTasks()).toBe(0);
    pendingDecodes[0].resolve(decoded('c'));
    expect(await result).toEqual({ status: 'superseded' });
    expect(source()).toBe('START');
  });

  it('an old history entry holding a non-GIF blob opens as a still', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: true, status: 200, blob: async () => ({ type: 'image/webp' }) });
    const result = await media.selectHistoryItem({ kind: 'gif', gifDataUrl: 'data:webp', src: 'data:still-webp', name: 'WEBP' });
    expect(result).toEqual({ status: 'done' });
    expect(source()).toBe('WEBP');
    expect(useGifStore.getState().frames).toHaveLength(0);
    expect(pendingDecodes).toHaveLength(0);
  });

  it('importVideoFrames rejects an empty extraction with a message', async () => {
    const result = await media.importVideoFrames([], 'CLIP');
    expect(result.status).toBe('error');
    expect(usePopupStore.getState().message).toMatch(/No frames/);
    expect(source()).toBe('START');
  });
});
