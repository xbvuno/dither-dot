import { describe, it, expect } from 'vitest';

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

const { default: useSizeStore, safeRatio } = await import('./media/sizeStore');
const { default: useDitherStore } = await import('./engine/ditherStore');
const { default: useParamsStore } = await import('./data/paramsStore');
const { default: usePinnedStore, DEFAULT_PINNED_IDS } = await import('./ui/pinnedStore');
const { default: useWatermarkStore } = await import('./media/watermarkStore');

function mergeInto(store, persisted) {
  const { merge } = store.persist.getOptions();
  return merge(persisted, store.getInitialState());
}

describe('persisted stores survive malformed storage', () => {
  const junk = [undefined, null, 'str', 42, [], { unrelated: true }];

  it.each([
    ['size', useSizeStore],
    ['dither', useDitherStore],
    ['params', useParamsStore],
    ['pinned', usePinnedStore],
    ['watermark', useWatermarkStore],
  ])('%s store keeps its defaults for garbage input', (_name, store) => {
    for (const value of junk) {
      expect(mergeInto(store, value)).toEqual(store.getInitialState());
    }
  });

  it('declares an explicit version', () => {
    for (const store of [useSizeStore, useDitherStore, useParamsStore, usePinnedStore, useWatermarkStore]) {
      expect(store.persist.getOptions().version).toBeGreaterThanOrEqual(1);
    }
  });

  it('size store drops invalid fields one by one', () => {
    const merged = mergeInto(useSizeStore, {
      size: { width: 'x', height: 10 },
      ratio: null,
      ratioLocked: 'yes',
      crop: { top: 1, bottom: 2, left: 3, right: 4 },
      aspectPreset: '7:5',
      aspectOffset: 4,
    });
    const initial = useSizeStore.getInitialState();
    expect(merged.size).toEqual(initial.size);
    expect(merged.ratio).toBeNull();
    expect(merged.ratioLocked).toBe(initial.ratioLocked);
    expect(merged.crop).toEqual({ top: 1, bottom: 2, left: 3, right: 4 });
    expect(merged.aspectPreset).toBe('free');
    expect(merged.aspectOffset).toBe(0.5);
  });

  it('dither store rejects unknown methods and out-of-range values', () => {
    const merged = mergeInto(useDitherStore, { method: 'bogus', amount: 5, seed: 3, enabled: false });
    expect(merged.method).toBe(useDitherStore.getInitialState().method);
    expect(merged.amount).toBe(useDitherStore.getInitialState().amount);
    expect(merged.seed).toBe(3);
    expect(merged.enabled).toBe(false);
  });

  it('params store never persists or restores functions', () => {
    const { partialize } = useParamsStore.persist.getOptions();
    const persisted = partialize(useParamsStore.getState());
    expect(Object.values(persisted).some((v) => typeof v === 'function')).toBe(false);
    expect(persisted).toHaveProperty('gamma');
    expect(persisted).toHaveProperty('forceCpu');

    const merged = mergeInto(useParamsStore, { gamma: 2, resetParams: null, setGamma: 1 });
    expect(merged.gamma).toBe(2);
    expect(typeof merged.resetParams).toBe('function');
    expect(typeof merged.setGamma).toBe('function');
  });

  it('pinned store filters unknown ids but keeps an empty selection', () => {
    expect(mergeInto(usePinnedStore, { pinnedIds: ['dither:amount', 'gone', 7, 'dither:amount'] }).pinnedIds)
      .toEqual(['dither:amount']);
    expect(mergeInto(usePinnedStore, { pinnedIds: [] }).pinnedIds).toEqual([]);
    expect(mergeInto(usePinnedStore, { pinnedIds: 'dither:amount' }).pinnedIds).toEqual(DEFAULT_PINNED_IDS);
  });
});

describe('size ratio math', () => {
  it('safeRatio guards null, zero and non-finite sizes', () => {
    expect(safeRatio(4, 2)).toBe(2);
    expect(safeRatio(4, null)).toBeNull();
    expect(safeRatio(4, 0, 1.5)).toBe(1.5);
    expect(safeRatio(NaN, 2, 1)).toBe(1);
    expect(safeRatio(Infinity, 2, 1)).toBe(1);
  });

  it('setWidth / setHeight never produce Infinity or NaN ratios', () => {
    useSizeStore.setState(useSizeStore.getInitialState(), true);
    useSizeStore.getState().setWidth(100);
    expect(useSizeStore.getState().ratio).toBeNull();
    useSizeStore.getState().setHeight(50);
    expect(useSizeStore.getState().ratio).toBe(2);
    useSizeStore.getState().setWidth(null);
    expect(useSizeStore.getState().ratio).toBe(2);
  });
});
