const DB_NAME = 'dither-dot-db';
const DB_VERSION = 1;
const STORE_NAME = 'app_state';
const HISTORY_KEY = 'gallery_history';

/** How long an open may stay pending (e.g. blocked by another tab) before it fails. */
export const DB_OPEN_TIMEOUT_MS = 4000;
/** How long a single transaction may run before it is aborted. */
export const DB_TRANSACTION_TIMEOUT_MS = 10000;

let openDbPromise = null;

function makeError(name, message) {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** True for the storage-full errors browsers raise from IndexedDB writes. */
export function isQuotaExceededError(error) {
  if (!error) return false;
  return (
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22
  );
}

function getIndexedDb() {
  try {
    // Reading `indexedDB` itself throws a SecurityError in some sandboxed contexts.
    return typeof indexedDB === 'undefined' ? null : indexedDB;
  } catch {
    return null;
  }
}

/** Forgets the cached connection so the next operation opens a fresh one. */
function dropConnection(promise, db) {
  if (!promise || openDbPromise === promise) openDbPromise = null;
  if (db) {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
}

function openDb() {
  if (openDbPromise) return openDbPromise;

  const promise = new Promise((resolve, reject) => {
    const factory = getIndexedDb();
    if (!factory) {
      reject(makeError('UnavailableError', 'IndexedDB is not available.'));
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(makeError('TimeoutError', 'Opening IndexedDB timed out (blocked by another tab?).'));
    }, DB_OPEN_TIMEOUT_MS);

    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    let request;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      fail(error instanceof Error ? error : makeError('UnknownError', 'Failed to open IndexedDB.'));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        // Opened after the timeout already failed the caller: release it.
        try {
          db.close();
        } catch {
          // ignore
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      // Another tab (or a reset) wants to upgrade/delete the database: close
      // so we do not block it; the next operation reopens.
      db.onversionchange = () => dropConnection(promise, db);
      db.onclose = () => dropConnection(promise, null);
      resolve(db);
    };

    request.onerror = () => fail(request.error || makeError('UnknownError', 'Failed to open IndexedDB.'));

    // Another tab holds an older version open. The open resumes if that tab
    // closes the connection; otherwise the timeout above fails it.
    request.onblocked = () => {
      console.warn('[gallery] IndexedDB open is blocked by another tab.');
    };
  });

  openDbPromise = promise;
  // A failed open is not cached: a later operation may succeed.
  promise.catch(() => dropConnection(promise, null));
  return promise;
}

function runTransaction(db, mode, operation) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let tx = null;
    let timer = null;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const finishResolve = (value) => finish(resolve, value);
    const finishReject = (error) => finish(reject, error);

    try {
      tx = db.transaction(STORE_NAME, mode);
    } catch (error) {
      finishReject(error instanceof Error ? error : makeError('UnknownError', 'IndexedDB transaction failed.'));
      return;
    }

    timer = setTimeout(() => {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      finishReject(makeError('TimeoutError', 'IndexedDB transaction timed out.'));
    }, DB_TRANSACTION_TIMEOUT_MS);

    tx.oncomplete = () => finishResolve(undefined);
    tx.onerror = () => finishReject(tx.error || makeError('UnknownError', 'IndexedDB transaction failed.'));
    tx.onabort = () => finishReject(tx.error || makeError('AbortError', 'IndexedDB transaction aborted.'));

    try {
      operation(tx.objectStore(STORE_NAME), finishResolve, finishReject);
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // ignore
      }
      finishReject(error instanceof Error ? error : makeError('UnknownError', 'IndexedDB operation failed.'));
    }
  });
}

async function withStore(mode, operation) {
  const promise = openDb();
  const db = await promise;
  try {
    return await runTransaction(db, mode, operation);
  } catch (error) {
    // The cached connection was closed under us (version change, browser
    // shutting down storage): reopen once and retry.
    if (error?.name === 'InvalidStateError') {
      dropConnection(promise, db);
      return runTransaction(await openDb(), mode, operation);
    }
    throw error;
  }
}

/**
 * Loads the stored gallery history. Resolves to [] when nothing is stored;
 * rejects when IndexedDB is unavailable or fails, so the caller can tell
 * "empty" from "could not read" and avoid overwriting what it never loaded.
 */
export async function loadGalleryHistoryFromDb() {
  const value = await withStore('readonly', (store, resolve, reject) => {
    const request = store.get(HISTORY_KEY);
    request.onsuccess = () => {
      const payload = request.result?.value;
      resolve(Array.isArray(payload) ? payload : []);
    };
    request.onerror = () => reject(request.error || makeError('UnknownError', 'Failed to read gallery history.'));
  });
  return Array.isArray(value) ? value : [];
}

/**
 * Saves the gallery history. Never rejects: resolves to `{ ok: true }` or
 * `{ ok: false, quotaExceeded, error }`.
 */
export async function saveGalleryHistoryToDb(history) {
  try {
    await withStore('readwrite', (store, _resolve, reject) => {
      // Resolved by the transaction's oncomplete, not the request: a quota
      // error can still abort the transaction at commit time.
      const request = store.put({ key: HISTORY_KEY, value: history, updatedAt: Date.now() });
      request.onerror = () => reject(request.error || makeError('UnknownError', 'Failed to write gallery history.'));
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, quotaExceeded: isQuotaExceededError(error), error };
  }
}

/** Deletes the stored gallery history. Never rejects; resolves to true on success. */
export async function clearGalleryHistoryFromDb() {
  try {
    await withStore('readwrite', (store, _resolve, reject) => {
      const request = store.delete(HISTORY_KEY);
      request.onerror = () => reject(request.error || makeError('UnknownError', 'Failed to clear gallery history.'));
    });
    return true;
  } catch {
    return false;
  }
}
