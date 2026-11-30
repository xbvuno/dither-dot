import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

function domError(name) {
  const error = new Error(name);
  error.name = name;
  return error;
}

/**
 * Minimal IndexedDB stand-in. `open`: 'success' | 'blocked' | 'error' | 'throw'.
 * `tx`: 'ok' | 'hang' | 'quota'.
 */
function createFakeIndexedDb({ open = 'success', tx: txMode = 'ok' } = {}) {
  const data = new Map();
  const dbs = [];
  let opens = 0;

  const makeDb = () => {
    const db = {
      closed: false,
      onversionchange: null,
      objectStoreNames: { contains: () => true },
      createObjectStore: () => {},
      close() {
        db.closed = true;
      },
      transaction() {
        if (db.closed) throw domError('InvalidStateError');
        const tx = { error: null, finished: false };
        const complete = () => {
          if (txMode === 'hang' || tx.finished) return;
          setTimeout(() => {
            tx.finished = true;
            tx.oncomplete?.();
          });
        };
        tx.abort = () => {
          if (tx.finished) throw domError('InvalidStateError');
          tx.finished = true;
          setTimeout(() => tx.onabort?.());
        };
        const request = (run) => {
          const req = {};
          setTimeout(() => {
            if (tx.finished) return;
            run(req);
            req.onsuccess?.();
            complete();
          });
          return req;
        };
        tx.objectStore = () => ({
          get: (key) => request((req) => {
            req.result = data.get(key);
          }),
          put: (value) => {
            if (txMode === 'quota') {
              const req = {};
              // Chrome reports quota at commit: the request succeeds, the transaction aborts.
              setTimeout(() => {
                req.onsuccess?.();
                tx.error = domError('QuotaExceededError');
                tx.finished = true;
                tx.onabort?.();
              });
              return req;
            }
            return request(() => data.set(value.key, value));
          },
          delete: (key) => request(() => data.delete(key)),
        });
        return tx;
      },
    };
    dbs.push(db);
    return db;
  };

  return {
    data,
    dbs,
    get opens() {
      return opens;
    },
    open() {
      opens++;
      if (open === 'throw') throw domError('SecurityError');
      const req = {};
      setTimeout(() => {
        if (open === 'success') {
          req.result = makeDb();
          req.onsuccess?.();
        } else if (open === 'blocked') {
          req.onblocked?.();
        } else if (open === 'error') {
          req.error = domError('UnknownError');
          req.onerror?.();
        }
      });
      return req;
    },
  };
}

async function loadModule() {
  vi.resetModules();
  return import('./galleryIndexedDb');
}

describe('galleryIndexedDb', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete globalThis.indexedDB;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('round-trips history', async () => {
    globalThis.indexedDB = createFakeIndexedDb();
    const db = await loadModule();
    const saved = db.saveGalleryHistoryToDb([{ id: 'a', src: 'x' }]);
    await vi.runAllTimersAsync();
    expect(await saved).toEqual({ ok: true });
    const loaded = db.loadGalleryHistoryFromDb();
    await vi.runAllTimersAsync();
    expect(await loaded).toEqual([{ id: 'a', src: 'x' }]);
  });

  it('fails gracefully when IndexedDB is missing', async () => {
    const db = await loadModule();
    await expect(db.loadGalleryHistoryFromDb()).rejects.toThrow(/not available/);
    expect((await db.saveGalleryHistoryToDb([])).ok).toBe(false);
    expect(await db.clearGalleryHistoryFromDb()).toBe(false);
  });

  it('fails gracefully when indexedDB.open throws', async () => {
    globalThis.indexedDB = createFakeIndexedDb({ open: 'throw' });
    const db = await loadModule();
    await expect(db.loadGalleryHistoryFromDb()).rejects.toThrow();
    expect((await db.saveGalleryHistoryToDb([])).ok).toBe(false);
  });

  it('times out a blocked open instead of hanging forever, then retries later', async () => {
    const fake = createFakeIndexedDb({ open: 'blocked' });
    globalThis.indexedDB = fake;
    const db = await loadModule();
    const loaded = db.loadGalleryHistoryFromDb();
    const assertion = expect(loaded).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(db.DB_OPEN_TIMEOUT_MS + 1);
    await assertion;

    // The failed open is not cached.
    const cleared = db.clearGalleryHistoryFromDb();
    await vi.advanceTimersByTimeAsync(db.DB_OPEN_TIMEOUT_MS + 1);
    expect(await cleared).toBe(false);
    expect(fake.opens).toBe(2);
  });

  it('rejects when open errors', async () => {
    globalThis.indexedDB = createFakeIndexedDb({ open: 'error' });
    const db = await loadModule();
    const loaded = db.loadGalleryHistoryFromDb();
    const assertion = expect(loaded).rejects.toMatchObject({ name: 'UnknownError' });
    await vi.runAllTimersAsync();
    await assertion;
  });

  it('reports QuotaExceededError raised at commit', async () => {
    globalThis.indexedDB = createFakeIndexedDb({ tx: 'quota' });
    const db = await loadModule();
    const saved = db.saveGalleryHistoryToDb([{ id: 'big', gifDataUrl: 'data:...' }]);
    await vi.runAllTimersAsync();
    const result = await saved;
    expect(result.ok).toBe(false);
    expect(result.quotaExceeded).toBe(true);
  });

  it('times out a transaction that never completes', async () => {
    globalThis.indexedDB = createFakeIndexedDb({ tx: 'hang' });
    const db = await loadModule();
    const saved = db.saveGalleryHistoryToDb([]);
    await vi.advanceTimersByTimeAsync(db.DB_TRANSACTION_TIMEOUT_MS + 10);
    const result = await saved;
    expect(result.ok).toBe(false);
    expect(result.error.name).toBe('TimeoutError');
  });

  it('closes on versionchange and reopens for the next operation', async () => {
    const fake = createFakeIndexedDb();
    globalThis.indexedDB = fake;
    const db = await loadModule();
    let pending = db.saveGalleryHistoryToDb([1]);
    await vi.runAllTimersAsync();
    expect((await pending).ok).toBe(true);

    fake.dbs[0].onversionchange();
    expect(fake.dbs[0].closed).toBe(true);

    pending = db.saveGalleryHistoryToDb([2]);
    await vi.runAllTimersAsync();
    expect((await pending).ok).toBe(true);
    expect(fake.opens).toBe(2);
    expect(fake.data.get('gallery_history').value).toEqual([2]);
  });

  it('recognises quota errors', async () => {
    const db = await loadModule();
    expect(db.isQuotaExceededError(domError('QuotaExceededError'))).toBe(true);
    expect(db.isQuotaExceededError({ code: 22 })).toBe(true);
    expect(db.isQuotaExceededError(domError('AbortError'))).toBe(false);
    expect(db.isQuotaExceededError(null)).toBe(false);
  });
});
