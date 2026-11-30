import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import useGalleryStore, { GALLERY_PRESETS } from '../data/galleryStore';

const IMAGE_STORE_KEY = 'dither-dot:image';

// The placeholder is a bundled image so the editor works offline and shows
// something immediately; fetchAutoDefaultImage swaps in a random photo when
// the network allows it.
const fallbackPreset = GALLERY_PRESETS.find((preset) => !preset.isGif) || GALLERY_PRESETS[0];

export const DEFAULT_IMAGE_STATE = {
  sourceImg: fallbackPreset.src,
  sourceName: fallbackPreset.name,
  sourceKind: 'default',
};

let autoDefaultPromise = null;

const AUTO_DEFAULT_TIMEOUT_MS = 6000;

function loadImageWithTimeout(src, timeoutMs) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => {
      img.src = '';
      reject(new Error('Timed out loading image'));
    }, timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Failed to load image texture from Picsum'));
    };
    img.src = src;
  });
}

/**
 * Replaces the placeholder source with a fresh random Picsum photo.
 * It only ever touches the source while it is still the untouched default:
 * if the user imports or picks anything while the request is in flight, the
 * result is dropped (also on failure). Concurrent calls share one request.
 */
export function fetchAutoDefaultImage() {
  if (autoDefaultPromise) return autoDefaultPromise;

  const isStillDefault = () => useImageStore.getState().sourceKind === 'default';

  autoDefaultPromise = (async () => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), AUTO_DEFAULT_TIMEOUT_MS);
      let response;
      try {
        response = await fetch(`https://picsum.photos/800/600?random=${Date.now()}`, {
          signal: controller.signal,
          cache: 'no-cache',
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!response.ok) {
        throw new Error(`Picsum HTTP error: ${response.status}`);
      }

      const finalUrl = response.url || 'https://picsum.photos/800/600';
      const picsumId = response.headers.get('picsum-id');
      const name = picsumId ? `RANDOM #${picsumId}` : 'RANDOM';

      // Verify the image can be loaded as an HTMLImageElement with anonymous crossOrigin
      await loadImageWithTimeout(finalUrl, AUTO_DEFAULT_TIMEOUT_MS);

      const newItem = {
        id: picsumId ? `random-picsum-${picsumId}` : `random-${Date.now()}`,
        name,
        src: finalUrl,
        thumb: picsumId ? `https://picsum.photos/id/${picsumId}/200/200` : finalUrl,
        isRandom: true,
      };

      useGalleryStore.getState().addRandomImage(newItem);
      if (isStillDefault()) {
        useImageStore.getState().setSource(newItem.src, newItem.name, 'default');
      }
      return newItem;
    } catch (error) {
      console.warn('Auto default image fetch failed, keeping the fallback image:', error);
      return null;
    } finally {
      autoDefaultPromise = null;
    }
  })();

  return autoDefaultPromise;
}

function purgeOversizedPersistedState(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.state?.sourceImg) {
          delete parsed.state.sourceImg;
          delete parsed.state.sourceName;
          delete parsed.state.sourceKind;
          localStorage.setItem(storageKey, JSON.stringify(parsed));
        }
      } catch {
        localStorage.removeItem(storageKey);
      }
    }
  } catch {
    // localStorage can be unavailable in hardened browser contexts.
  }
}

purgeOversizedPersistedState(IMAGE_STORE_KEY);

const useImageStore = create(
  persist(
    (set) => ({
      ...DEFAULT_IMAGE_STATE,
      engineReady: false,
      exportPreviewUrl: null,
      exportUpscale: 1,
      lastRenderJobId: null,

      setEngineReady: (ready) => set({ engineReady: Boolean(ready) }),

      setExportUpscale: (upscale) => set({ exportUpscale: Math.max(1, Math.floor(Number(upscale) || 1)) }),

      /**
       * Plain setter. Side effects of a source change (stopping the webcam,
       * clearing animation frames, history) are coordinated by mediaService.
       */
      setSource: (src, name, kind = 'preset') => set({ sourceImg: src, sourceName: name, sourceKind: kind }),

      setSourceName: (name) => set({ sourceName: name }),

      setExportPreviewUrl: (url) => set({ exportPreviewUrl: url || null }),

      clearExportPreviewUrl: () => set({ exportPreviewUrl: null }),
    }),
    {
      name: IMAGE_STORE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        exportUpscale: state.exportUpscale,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.sourceImg = DEFAULT_IMAGE_STATE.sourceImg;
          state.sourceName = DEFAULT_IMAGE_STATE.sourceName;
          state.sourceKind = DEFAULT_IMAGE_STATE.sourceKind;
        }
      },
    }
  )
);

export default useImageStore;