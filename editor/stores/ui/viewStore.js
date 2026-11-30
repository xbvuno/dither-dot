import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { asBoolean, asEnum, createPersistOptions } from '../persistUtils';
import useGifStore from '../media/gifStore';

const SPLIT_DIRECTIONS = ['vertical', 'horizontal'];
const SPLIT_FIRST_VIEWS = ['original', 'pre_dithering'];

const PERSIST_SCHEMA = {
  splitView: asBoolean,
  splitDirection: (v) => asEnum(v, SPLIT_DIRECTIONS),
  // 'post_process' was renamed to 'pre_dithering'.
  splitFirstView: (v) => asEnum(v === 'post_process' ? 'pre_dithering' : v, SPLIT_FIRST_VIEWS),
  previewScrollbars: asBoolean,
  gifThumbnails: asBoolean,
};

const useViewStore = create(
  persist(
    (set) => ({
      previewingOriginal: false,
      setPreviewingOriginal: (v) => set({ previewingOriginal: v }),

      splitView: false,
      setSplitView: (v) => {
        set({ splitView: Boolean(v) });
        window.dispatchEvent(new CustomEvent('split-compare-layout-changed'));
      },
      toggleSplitView: () => {
        set((s) => ({ splitView: !s.splitView }));
        window.dispatchEvent(new CustomEvent('split-compare-layout-changed'));
      },

      splitDirection: 'vertical',
      setSplitDirection: (d) => {
        set({ splitDirection: d || 'vertical' });
        window.dispatchEvent(new CustomEvent('split-compare-layout-changed'));
      },

      splitFirstView: 'pre_dithering',
      setSplitFirstView: (v) => {
        const val = v === 'post_process' ? 'pre_dithering' : (v || 'pre_dithering');
        set({ splitFirstView: val });
        window.dispatchEvent(new CustomEvent('split-compare-layout-changed'));
      },

      previewScrollbars: true,
      setPreviewScrollbars: (v) => set({ previewScrollbars: Boolean(v) }),

      gifThumbnails: true,
      setGifThumbnails: (v) => {
        const val = Boolean(v);
        set({ gifThumbnails: val });
        try {
          useGifStore.getState().setThumbnailsEnabled(val);
        } catch {
          // ignore if gifStore is not yet initialized
        }
      },

      activeSliderId: null,
      setActiveSliderId: (id) => set({ activeSliderId: id }),
      clearActiveSlider: () => set({ activeSliderId: null }),
    }),
    createPersistOptions({
      name: 'dither-dot:view-state',
      version: 1,
      schema: PERSIST_SCHEMA,
    })
  )
);

export default useViewStore;

