import { create } from 'zustand';
import statue from '../../assets/STATUE.jpg';
import sunset from '../../assets/SUNSET.jpg';
import flames from '../../assets/FLAMES.jpg';
import pizzaCow from '../../assets/PIZZA_COW.gif';
import {
  clearGalleryHistoryFromDb,
  loadGalleryHistoryFromDb,
  saveGalleryHistoryToDb,
} from '../../utils/galleryIndexedDb';
import { notify } from '../ui/popupStore';

export const GALLERY_PRESETS = [
  { id: 'preset-statue', src: statue, name: 'STATUE' },
  { id: 'preset-sunset', src: sunset, name: 'SUNSET' },
  { id: 'preset-flames', src: flames, name: 'FLAMES' },
  { id: 'preset-pizza-cow', src: pizzaCow, name: 'PIZZA_COW', isGif: true },
];

export const INITIAL_RANDOM_SEEDS = [
  'cyber-cat',
  'retro-wave',
  'urban-neon',
  'abstract-art',
  'vapor-grid',
  'cosmic-dust',
];

export function createRandomItems(seeds = INITIAL_RANDOM_SEEDS) {
  return seeds.map((seed, index) => ({
    id: `random-${seed}`,
    name: `RANDOM ${index + 1}`,
    src: `https://picsum.photos/seed/${encodeURIComponent(seed)}/800/600`,
    thumb: `https://picsum.photos/seed/${encodeURIComponent(seed)}/200/200`,
    isRandom: true,
  }));
}

const MAX_HISTORY_ITEMS = 20;

// False when the stored history could not be read (IndexedDB unavailable,
// blocked or failing): writing would then replace history we never loaded,
// so the gallery stays in memory for this session.
let canPersistHistory = true;
let quotaWarningShown = false;

async function saveHistory(history) {
  const result = await saveGalleryHistoryToDb(history);
  if (result.ok) return;
  if (result.quotaExceeded) {
    if (!quotaWarningShown) {
      quotaWarningShown = true;
      notify('Browser storage is full: recent imports stay in the gallery for this session but will not be saved.', 'warning');
    }
    return;
  }
  console.warn('[gallery] Failed to save history:', result.error);
}

/**
 * Writes history to IndexedDB, but never before the stored history was
 * loaded: an early write would replace the user's saved history with only
 * the items imported in the first moments after startup.
 */
function persistHistory(get, nextHistory) {
  if (!get().hasHydratedHistory || !canPersistHistory) return;
  void saveHistory(nextHistory);
}

function normalizeHistoryEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const src = typeof entry.src === 'string' ? entry.src : '';
  const name = typeof entry.name === 'string' ? entry.name : 'IMPORTED';
  if (!src) return null;

  // Video frames in history are treated as static images (hide the video/film symbol)
  const isVideo = isVideoItem(name);
  const kind = !isVideo && entry.kind === 'gif' ? 'gif' : 'image';
  const gifDataUrl = kind === 'gif' && typeof entry.gifDataUrl === 'string' ? entry.gifDataUrl : null;

  return {
    id: typeof entry.id === 'string' ? entry.id : `hist-${Date.now()}`,
    src,
    name,
    kind,
    gifDataUrl,
  };
}

function isVideoItem(name) {
  const normName = String(name || '').trim().toLowerCase();
  return (
    normName.includes('(video)') ||
    normName.includes('frames)') ||
    normName.endsWith('.mp4') ||
    normName.endsWith('.webm') ||
    normName.endsWith('.mov') ||
    normName.endsWith('.m4v') ||
    normName.endsWith('.mkv') ||
    normName.endsWith('.avi')
  );
}

function isPresetItem(src, name, gifDataUrl) {
  const normName = String(name || '').trim().toUpperCase();
  if (normName.startsWith('RANDOM') || (typeof src === 'string' && src.includes('picsum.photos'))) {
    return true;
  }
  return GALLERY_PRESETS.some((p) => {
    const pName = p.name.toUpperCase();
    if (pName === normName) return true;
    if (src && p.src === src) return true;
    if (gifDataUrl && p.src === gifDataUrl) return true;
    return false;
  });
}

const useGalleryStore = create((set, get) => ({
  history: [],
  hasHydratedHistory: false,
  randomImages: createRandomItems(),

  refreshRandomImages: () => {
    const timestamp = Date.now();
    const newSeeds = Array.from({ length: 6 }, (_, i) => `rnd-${timestamp}-${i + 1}`);
    const newItems = createRandomItems(newSeeds);
    set({ randomImages: newItems });
    return newItems;
  },

  addRandomImage: (item) => {
    set((state) => {
      const filtered = state.randomImages.filter(
        (r) => r.id !== item.id && r.src !== item.src && r.name.toUpperCase() !== item.name.toUpperCase()
      );
      return {
        randomImages: [item, ...filtered],
      };
    });
  },

  hydrateHistory: async () => {
    let storedHistory = [];
    try {
      storedHistory = await loadGalleryHistoryFromDb();
    } catch (error) {
      canPersistHistory = false;
      console.warn('[gallery] Failed to load history; gallery history will not be saved this session:', error);
    }
    const normalized = Array.isArray(storedHistory)
      ? storedHistory.map(normalizeHistoryEntry).filter(Boolean)
      : [];
    const filtered = normalized.filter((entry) => !isPresetItem(entry.src, entry.name, entry.gifDataUrl));

    // Items imported while the database was still loading come first and are
    // merged with the stored ones instead of being overwritten by them.
    const pending = get().history;
    const pendingIds = new Set(pending.map((entry) => entry.id));
    const pendingNames = new Set(pending.map((entry) => String(entry.name).toUpperCase()));
    const merged = [
      ...pending,
      ...filtered.filter((entry) => !pendingIds.has(entry.id) && !pendingNames.has(String(entry.name).toUpperCase())),
    ].slice(0, MAX_HISTORY_ITEMS);

    set({ history: merged, hasHydratedHistory: true });
    if (pending.length > 0) {
      persistHistory(get, merged);
    }
  },

  pushHistory: (src, name) => {
    if (isPresetItem(src, name)) return;
    let nextHistory = [];
    set((state) => {
      const deduped = state.history.filter((e) => e.src !== src && e.name.toUpperCase() !== String(name || '').toUpperCase());
      const entry = {
        id: `hist-${Date.now()}`,
        src,
        name,
        kind: 'image',
        gifDataUrl: null,
      };
      nextHistory = [entry, ...deduped].slice(0, MAX_HISTORY_ITEMS);
      return { history: nextHistory };
    });
    persistHistory(get, nextHistory);
  },

  pushGifHistory: (previewSrc, name, gifDataUrl) => {
    if (isPresetItem(previewSrc, name, gifDataUrl)) return;
    if (isVideoItem(name)) {
      get().pushHistory(previewSrc, name);
      return;
    }
    let nextHistory = [];
    set((state) => {
      const deduped = state.history.filter((e) => e.gifDataUrl !== gifDataUrl && e.name.toUpperCase() !== String(name || '').toUpperCase());
      const entry = {
        id: `hist-${Date.now()}`,
        src: previewSrc,
        name,
        kind: 'gif',
        gifDataUrl,
      };
      nextHistory = [entry, ...deduped].slice(0, MAX_HISTORY_ITEMS);
      return { history: nextHistory };
    });
    persistHistory(get, nextHistory);
  },

  removeHistoryItem: (id) => {
    let nextHistory = [];
    set((state) => {
      nextHistory = state.history.filter((entry) => entry.id !== id);
      return { history: nextHistory };
    });
    persistHistory(get, nextHistory);
  },

  renameHistoryItem: (id, name) => {
    let nextHistory = [];
    set((state) => {
      nextHistory = state.history.map((entry) =>
        entry.id === id ? { ...entry, name } : entry
      );
      return { history: nextHistory };
    });
    persistHistory(get, nextHistory);
  },

  clearHistory: () => {
    set({ history: [] });
    void clearGalleryHistoryFromDb();
  },
}));

void useGalleryStore.getState().hydrateHistory();

export default useGalleryStore;
