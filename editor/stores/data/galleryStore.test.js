import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  loadGalleryHistoryFromDb: vi.fn(),
  saveGalleryHistoryToDb: vi.fn(),
  clearGalleryHistoryFromDb: vi.fn(async () => true),
}));
const popup = vi.hoisted(() => ({ notify: vi.fn() }));

vi.mock('../../utils/galleryIndexedDb', () => db);
vi.mock('../ui/popupStore', () => popup);

async function loadStore() {
  vi.resetModules();
  const { default: store } = await import('./galleryStore');
  // Let the import-time hydrateHistory() settle.
  await vi.waitFor(() => expect(store.getState().hasHydratedHistory).toBe(true));
  return store;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('galleryStore persistence failures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('warns once on quota and keeps history in memory', async () => {
    db.loadGalleryHistoryFromDb.mockResolvedValue([]);
    db.saveGalleryHistoryToDb.mockResolvedValue({ ok: false, quotaExceeded: true, error: new Error('quota') });
    const store = await loadStore();

    store.getState().pushGifHistory('blob:a', 'a.gif', 'data:image/gif;base64,AAAA');
    store.getState().pushHistory('blob:b', 'b.png');
    await flush();

    expect(store.getState().history.map((e) => e.name)).toEqual(['b.png', 'a.gif']);
    expect(db.saveGalleryHistoryToDb).toHaveBeenCalledTimes(2);
    expect(popup.notify).toHaveBeenCalledTimes(1);
    expect(popup.notify.mock.calls[0][1]).toBe('warning');
  });

  it('does not overwrite stored history it could not load', async () => {
    db.loadGalleryHistoryFromDb.mockRejectedValue(new Error('blocked'));
    const store = await loadStore();

    store.getState().pushHistory('blob:c', 'c.png');
    await flush();

    expect(store.getState().history).toHaveLength(1);
    expect(db.saveGalleryHistoryToDb).not.toHaveBeenCalled();
    expect(popup.notify).not.toHaveBeenCalled();
  });

  it('stays quiet on non-quota save failures', async () => {
    db.loadGalleryHistoryFromDb.mockResolvedValue([]);
    db.saveGalleryHistoryToDb.mockResolvedValue({ ok: false, quotaExceeded: false, error: new Error('x') });
    const store = await loadStore();

    store.getState().pushHistory('blob:d', 'd.png');
    await flush();

    expect(store.getState().history).toHaveLength(1);
    expect(popup.notify).not.toHaveBeenCalled();
  });
});
