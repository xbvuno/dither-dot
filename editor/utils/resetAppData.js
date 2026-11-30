import { STORAGE_PREFIX, suspendPersistence } from '../stores/persistUtils';
import { clearGalleryHistoryFromDb } from './galleryIndexedDb';

const GALLERY_CLEAR_TIMEOUT_MS = 1500;

function removePrefixedKeys(storage) {
  if (!storage) return;
  const keys = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  keys.forEach((key) => storage.removeItem(key));
}

function getStorage(name) {
  try {
    return typeof window !== 'undefined' ? window[name] : null;
  } catch {
    return null;
  }
}

/**
 * Removes this app's data and reloads: every `dither-dot:` key in
 * localStorage / sessionStorage (preferences, imported palettes, LAST USED
 * template, panel sizes) and the gallery history in IndexedDB. Other data on
 * the same origin is left alone.
 *
 * Store persistence is suspended first so no pending zustand write can put
 * state back between the clear and the reload.
 */
export async function resetAppData() {
  suspendPersistence();

  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      removePrefixedKeys(getStorage(name));
    } catch {
      // ignore: storage unavailable
    }
  }

  try {
    // Never let a stuck IndexedDB open block the reset.
    await Promise.race([
      clearGalleryHistoryFromDb(),
      new Promise((resolve) => setTimeout(resolve, GALLERY_CLEAR_TIMEOUT_MS)),
    ]);
  } catch {
    // ignore: IndexedDB unavailable
  }

  // Anything outside the stores that wrote a key meanwhile is cleared again.
  try {
    removePrefixedKeys(getStorage('localStorage'));
  } catch {
    // ignore
  }

  window.location.reload();
}
