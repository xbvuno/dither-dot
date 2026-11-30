import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

const outputCanvas = { width: 4, height: 3 };

vi.mock('../utils/canvasRegistry', () => ({
  getOutputCanvas: vi.fn(() => outputCanvas),
}));

vi.mock('../utils/exportGif', () => ({
  exportCurrentGif: vi.fn(),
  createUpscaledCanvas: vi.fn((canvas, upscale) => ({ width: canvas.width * upscale, height: canvas.height * upscale })),
  canvasToBlob: vi.fn(async (canvas) => ({ type: 'image/png', size: canvas.width * canvas.height })),
  downloadBlob: vi.fn(),
  isAbortError: (error) => error?.name === 'AbortError',
}));

const exportGif = await import('../utils/exportGif');
const { default: useExportStore } = await import('../stores/ui/exportStore');
const { default: useImageStore } = await import('../stores/media/imageStore');
const { default: useGifStore } = await import('../stores/media/gifStore');
const exportService = await import('./exportService');

const still = { isGifSource: false, upscale: 2 };
const gif = { isGifSource: true, upscale: 1 };
const exportState = () => useExportStore.getState();

describe('exportService', () => {
  let urlCount = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    urlCount = 0;
    vi.stubGlobal('URL', Object.assign(Object.create(URL), {
      createObjectURL: vi.fn(() => `blob:${++urlCount}`),
      revokeObjectURL: vi.fn(),
    }));
    exportService.stop();
    exportService.clearStatus();
    useExportStore.setState({
      previewBlob: null, previewUrl: null, previewSignature: null, previewWidth: 0, previewHeight: 0, busy: null,
    });
    useImageStore.setState({ lastRenderJobId: 1 });
    useGifStore.setState({ renderGeneration: 1 });
  });

  afterEach(() => {
    exportService.stop();
    vi.unstubAllGlobals();
  });

  it('generates a still preview valid for the current output only', async () => {
    await exportService.generatePreview(still);

    expect(exportState().previewUrl).toBe('blob:1');
    expect(exportState().previewWidth).toBe(8);
    expect(exportState().previewHeight).toBe(6);
    expect(exportState().busy).toBe(null);
    expect(exportService.isPreviewValidFor(exportService.getCurrentSignature(still))).toBe(true);

    useImageStore.setState({ lastRenderJobId: 2 });
    expect(exportService.isPreviewValidFor(exportService.getCurrentSignature(still))).toBe(false);
  });

  it('revokes the previous object URL when the preview is replaced', async () => {
    await exportService.generatePreview(still);
    await exportService.generatePreview(still);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
    expect(exportState().previewUrl).toBe('blob:2');
  });

  it('cancels a GIF generation and reports it', async () => {
    exportGif.exportCurrentGif.mockImplementation(({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Export cancelled.', 'AbortError')));
    }));

    const running = exportService.generatePreview(gif);
    await vi.waitFor(() => expect(exportGif.exportCurrentGif).toHaveBeenCalled());
    expect(exportState().busy).toBe('generate');
    expect(exportState().status).toBe('RENDERING FRAMES: 0%');

    exportService.cancelGeneration();
    await running;
    expect(exportState().status).toBe('EXPORT CANCELLED.');
    expect(exportState().busy).toBe(null);
    expect(exportState().previewUrl).toBe(null);
  });

  it('releasePage cancels a GIF generation silently', async () => {
    exportGif.exportCurrentGif.mockImplementation(({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Export cancelled.', 'AbortError')));
    }));

    const running = exportService.generatePreview(gif);
    await vi.waitFor(() => expect(exportGif.exportCurrentGif).toHaveBeenCalled());
    exportService.releasePage();
    await running;
    expect(exportState().status).toBe(null);
    expect(exportState().busy).toBe(null);
  });

  it('keys a GIF preview to the generation the export reports', async () => {
    exportGif.exportCurrentGif.mockResolvedValue({ blob: { type: 'image/gif' }, width: 10, height: 10, generation: 5 });
    await exportService.generatePreview(gif);
    expect(exportService.isPreviewValidFor(exportService.getCurrentSignature(gif))).toBe(false);
    useGifStore.setState({ renderGeneration: 5 });
    expect(exportService.isPreviewValidFor(exportService.getCurrentSignature(gif))).toBe(true);
  });

  it('refuses to save a GIF that was not generated', async () => {
    await exportService.save({ ...gif, baseName: 'OUT' });
    expect(exportGif.downloadBlob).not.toHaveBeenCalled();
    expect(exportState().status).toBe('Generate the GIF before saving.');
  });

  it('saves a still from the valid preview without rendering again', async () => {
    await exportService.generatePreview(still);
    const blob = exportState().previewBlob;
    exportGif.canvasToBlob.mockClear();

    await exportService.save({ ...still, baseName: 'OUT' });
    expect(exportGif.canvasToBlob).not.toHaveBeenCalled();
    expect(exportGif.downloadBlob).toHaveBeenCalledWith(blob, 'OUT.png');
    expect(exportState().status).toBe('PNG EXPORTED.');
  });

  it('renders a fresh still when the preview is stale', async () => {
    await exportService.generatePreview(still);
    useImageStore.setState({ lastRenderJobId: 9 });
    exportGif.canvasToBlob.mockClear();

    await exportService.save({ ...still, baseName: 'OUT' });
    expect(exportGif.canvasToBlob).toHaveBeenCalledTimes(1);
  });

  it('runs one action at a time', async () => {
    useExportStore.setState({ busy: 'copy' });
    expect(await exportService.save({ ...still, baseName: 'OUT' })).toBe(false);
    expect(exportGif.downloadBlob).not.toHaveBeenCalled();
  });

  it('clears status messages after their duration', async () => {
    vi.useFakeTimers();
    try {
      exportService.showStatus('HELLO', 1000);
      expect(exportState().status).toBe('HELLO');
      vi.advanceTimersByTime(1000);
      expect(exportState().status).toBe(null);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the preview when the source changes, once started', async () => {
    await exportService.generatePreview(still);
    useImageStore.setState({ sourceImg: 'a.png' });
    expect(exportState().previewUrl).toBe('blob:1'); // not started yet

    exportService.start();
    exportService.start(); // idempotent
    useImageStore.setState({ sourceImg: 'b.png' });
    expect(exportState().previewUrl).toBe(null);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);

    await exportService.generatePreview(still);
    exportService.stop();
    useImageStore.setState({ sourceImg: 'c.png' });
    expect(exportState().previewUrl).not.toBe(null);
  });
});
