import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

const { default: useTemplateStore } = await import('../stores/data/templateStore');
const { default: useParamsStore } = await import('../stores/data/paramsStore');
const { default: useDitherStore } = await import('../stores/engine/ditherStore');
const { default: usePaletteStore } = await import('../stores/data/paletteStore');
const { default: usePageStore, PAGE } = await import('../stores/ui/pageStore');
const templateService = await import('./templateService');
const { LAST_USED_DEBOUNCE_MS } = templateService;

const currentGamma = () => useTemplateStore.getState().currentTemplate?.params?.gamma;
const selection = () => useTemplateStore.getState().selectedTemplateId;

describe('templateService', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    // pagehide is a window event; node has no window.
    vi.stubGlobal('window', new EventTarget());
    templateService.start();
    templateService.start(); // idempotent
    // Let the startup applyTemplate('default') settle (apply guard + palette generation).
    await vi.advanceTimersByTimeAsync(200);
  });

  afterAll(() => {
    templateService.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  beforeEach(async () => {
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS * 2);
    usePaletteStore.setState({ isAutoExtracting: false });
    usePageStore.setState({ currentPage: PAGE.DITHER });
    useParamsStore.setState({ gamma: 1 });
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS * 2);
    useTemplateStore.setState({ selectedTemplateId: 'default' });
  });

  afterEach(() => {
    templateService.start();
  });

  it('starts every session from DEFAULT', async () => {
    expect(useTemplateStore.getState().currentTemplate?.name).toBe('LAST USED');
  });

  it('selects LAST USED at once and saves the snapshot after the debounce', async () => {
    useParamsStore.setState({ gamma: 1.5 });
    expect(selection()).toBe('current');
    expect(currentGamma()).toBe(1);

    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS - 50);
    useParamsStore.setState({ gamma: 1.7 });
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS - 50);
    expect(currentGamma()).toBe(1); // restarted by the second edit

    await vi.advanceTimersByTimeAsync(50);
    expect(currentGamma()).toBe(1.7);
  });

  it('ignores changes to fields that are not part of a template', async () => {
    usePaletteStore.setState({ isGeneratingPalette: true });
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS);
    usePaletteStore.setState({ isGeneratingPalette: false });
    expect(selection()).toBe('default');
  });

  it('records nothing on the import page', async () => {
    usePageStore.setState({ currentPage: PAGE.IMPORT });
    useParamsStore.setState({ gamma: 2 });
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS);
    expect(selection()).toBe('default');
    expect(currentGamma()).toBe(1);
  });

  it('records nothing while a palette is auto-extracted', async () => {
    usePaletteStore.setState({ isAutoExtracting: true });
    useDitherStore.setState({ amount: 0.123 });
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS);
    expect(selection()).toBe('default');
  });

  it('drops a pending snapshot when a template is applied', async () => {
    const before = useTemplateStore.getState().currentTemplate;
    useParamsStore.setState({ gamma: 1.9 });
    useTemplateStore.getState().applyTemplate('default', { includePinned: false });
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS * 2);
    expect(useTemplateStore.getState().currentTemplate).toBe(before);
    expect(selection()).toBe('default');
  });

  it('flushes a pending snapshot on pagehide', () => {
    useParamsStore.setState({ gamma: 1.3 });
    expect(currentGamma()).toBe(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(currentGamma()).toBe(1.3);
  });

  it('stops tracking after stop() and drops the pending snapshot', async () => {
    useParamsStore.setState({ gamma: 1.4 });
    templateService.stop();
    templateService.stop(); // idempotent
    await vi.advanceTimersByTimeAsync(LAST_USED_DEBOUNCE_MS);
    expect(currentGamma()).toBe(1);

    useTemplateStore.setState({ selectedTemplateId: 'default' });
    useParamsStore.setState({ gamma: 1.6 });
    expect(selection()).toBe('default');
    window.dispatchEvent(new Event('pagehide'));
    expect(currentGamma()).toBe(1);
  });
});
