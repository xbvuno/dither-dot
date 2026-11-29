import { describe, it, expect, beforeEach } from 'vitest';

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

const { default: usePageStore, PAGE } = await import('../pageStore');

describe('pageStore', () => {
  beforeEach(() => {
    usePageStore.setState({ currentPage: PAGE.IMPORT, exportOpen: false });
  });

  it('switches currentPage for standard editor tabs', () => {
    usePageStore.getState().setPage(PAGE.DITHER);
    expect(usePageStore.getState().currentPage).toBe(PAGE.DITHER);
    expect(usePageStore.getState().exportOpen).toBe(false);
  });

  it('toggles exportOpen without changing currentPage when selecting PAGE.EXPORT', () => {
    usePageStore.getState().setPage(PAGE.PALETTE);
    usePageStore.getState().setPage(PAGE.EXPORT);
    expect(usePageStore.getState().currentPage).toBe(PAGE.PALETTE);
    expect(usePageStore.getState().exportOpen).toBe(true);

    usePageStore.getState().setPage(PAGE.EXPORT);
    expect(usePageStore.getState().exportOpen).toBe(false);
  });
});
