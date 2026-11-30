import { create } from 'zustand';
import { notify } from '../ui/popupStore';

const DEFAULT_GIF_STATE = {
  frames: [],
  currentFrameIndex: 0,
  playing: false,
  playbackDelay: 100,
  playbackSpeed: 1,
  frameStates: [],
  renderedThumbnails: {},
  renderedFrames: {},
  thumbnailsEnabled: true,
  loopCount: 0,
  selectedFrameIndices: [0],
  zoom: 1,
  exporting: false,
  clipboardFrames: [],
  /** Bumped whenever every rendered frame becomes stale (new frames, new settings). */
  renderGeneration: 0,
};

const clampFrameIndex = (index, max) => {
  if (max <= 0) return 0;
  const value = Number(index);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max - 1, Math.floor(value)));
};

const clampSpeed = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.1, Math.min(10, n));
};

const clampDelay = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 100;
  return Math.max(20, Math.min(5000, Math.round(n)));
};

const clampZoom = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.25, Math.min(1.0, Math.round(n * 100) / 100));
};

let originIdCounter = 0;
let instanceIdCounter = 0;

export const createOriginId = () => `orig_${Date.now().toString(36)}_${(++originIdCounter).toString(36)}`;
export const createInstanceId = () => `tl_${Date.now().toString(36)}_${(++instanceIdCounter).toString(36)}`;

// Monotonic across clearFrames(), so an old generation can never match a new source.
let renderGenerationCounter = 0;
const nextRenderGeneration = () => ++renderGenerationCounter;

/**
 * Wraps a frame-editing action so it does nothing while a GIF export is
 * reading the frames: the export must see the same frames from start to end.
 */
const unlessExporting = (get, action) => (...args) => {
  if (get().exporting) return undefined;
  return action(...args);
};

/** Valid, unique, ascending frame indices; out-of-range or non-integer values are dropped. */
const toIndexList = (indices, length) => {
  const arr = Array.isArray(indices) ? indices : (indices == null ? [] : [indices]);
  const unique = new Set();
  for (const raw of arr) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n < length) unique.add(n);
  }
  return Array.from(unique).sort((a, b) => a - b);
};

/** A new timeline instance of a frame that shares its pixels and render cache (originId). */
const cloneFrame = (frame) => ({
  ...frame,
  id: createInstanceId(),
  originId: frame.originId || frame.id || createOriginId(),
});

/**
 * Rebuilds frameStates and the index-keyed render caches for a new frame
 * order. Origin-keyed entries are kept while a frame or the clipboard still
 * references the origin; index keys are re-derived from them. A frame whose
 * origin is being rendered stays 'rendering' (the result arrives by originId).
 */
const realignFrameCaches = (state, nextFrames, clipboardFrames = state.clipboardFrames) => {
  const referenced = new Set();
  nextFrames.forEach((frame) => referenced.add(frame.originId));
  (clipboardFrames || []).forEach((frame) => referenced.add(frame.originId));

  const renderingOrigins = new Set();
  state.frames.forEach((frame, idx) => {
    if (state.frameStates[idx] === 'rendering') renderingOrigins.add(frame.originId);
  });

  const renderedThumbnails = {};
  const renderedFrames = {};
  Object.keys(state.renderedThumbnails).forEach((key) => {
    if (referenced.has(key)) renderedThumbnails[key] = state.renderedThumbnails[key];
  });
  Object.keys(state.renderedFrames).forEach((key) => {
    if (referenced.has(key)) renderedFrames[key] = state.renderedFrames[key];
  });

  const frameStates = nextFrames.map((frame, idx) => {
    const thumb = renderedThumbnails[frame.originId];
    if (thumb !== undefined) renderedThumbnails[idx] = thumb;
    const cached = renderedFrames[frame.originId];
    if (cached) {
      renderedFrames[idx] = cached;
      return 'done';
    }
    return renderingOrigins.has(frame.originId) ? 'rendering' : 'pending';
  });

  return { frameStates, renderedThumbnails, renderedFrames };
};

const useGifStore = create((set, get) => ({
  ...DEFAULT_GIF_STATE,

  setFrames: (frames, loopCount = 0, options = {}) => {
    const rawFrames = Array.isArray(frames) ? frames : [];
    const nextFrames = rawFrames.map((frame) => {
      const originId = frame.originId || frame.id || createOriginId();
      return {
        ...frame,
        id: frame.id || createInstanceId(),
        originId,
        delay: clampDelay(frame.delay),
      };
    });
    const firstFrameDelay = nextFrames[0]?.delay;
    const thumbnailsEnabled = options.thumbnailsEnabled !== undefined ? Boolean(options.thumbnailsEnabled) : true;
    set({
      frames: nextFrames,
      currentFrameIndex: 0,
      selectedFrameIndices: [0],
      playing: false,
      playbackDelay: clampDelay(firstFrameDelay),
      frameStates: nextFrames.map(() => 'pending'),
      renderedThumbnails: {},
      renderedFrames: {},
      thumbnailsEnabled,
      loopCount: Number.isFinite(loopCount) ? loopCount : 0,
      renderGeneration: nextRenderGeneration(),
    });
  },

  clearFrames: () => {
    set({ ...DEFAULT_GIF_STATE, renderGeneration: nextRenderGeneration() });
  },

  setExporting: (exporting) => {
    set({ exporting: Boolean(exporting) });
  },

  setSelectedFrameIndices: (indices) => {
    set((state) => ({ selectedFrameIndices: toIndexList(indices, state.frames.length) }));
  },

  setZoom: (zoom) => {
    set({ zoom: clampZoom(zoom) });
  },

  setCurrentFrameIndex: (index) => {
    set((state) => {
      const nextIndex = clampFrameIndex(index, state.frames.length);
      const nextDelay = clampDelay(state.frames[nextIndex]?.delay);

      return {
        currentFrameIndex: nextIndex,
        playbackDelay: nextDelay,
      };
    });
  },

  setPlaying: (playing) => {
    set({ playing: Boolean(playing) });
  },

  setPlaybackSpeed: (speed) => {
    set({ playbackSpeed: clampSpeed(speed) });
  },

  setThumbnailsEnabled: (enabled) => {
    set({ thumbnailsEnabled: Boolean(enabled) });
  },

  /**
   * Sets the delay of the selected frames (or the current one). playbackDelay
   * always mirrors the current frame, so editing frames that do not include
   * the current one leaves it unchanged.
   */
  setPlaybackDelay: unlessExporting(get, (delay) => {
    set((state) => {
      const nextDelay = clampDelay(delay);
      if (state.frames.length <= 0) {
        return { playbackDelay: nextDelay };
      }

      const targetIndices = state.selectedFrameIndices && state.selectedFrameIndices.length > 0
        ? state.selectedFrameIndices
        : [state.currentFrameIndex];

      const targetsSet = new Set(targetIndices.map((i) => clampFrameIndex(i, state.frames.length)));
      let changed = false;
      const nextFrames = state.frames.map((frame, idx) => {
        if (targetsSet.has(idx) && frame.delay !== nextDelay) {
          changed = true;
          return { ...frame, delay: nextDelay };
        }
        return frame;
      });
      if (!changed) return state;

      const currentIndex = clampFrameIndex(state.currentFrameIndex, nextFrames.length);
      return {
        frames: nextFrames,
        playbackDelay: clampDelay(nextFrames[currentIndex]?.delay),
      };
    });
  }),

  markFrameRendering: (indexOrOrigin) => {
    set((state) => {
      if (state.frames.length === 0) return state;

      let targetOriginId = null;
      let targetIndex = -1;

      if (typeof indexOrOrigin === 'number') {
        targetIndex = clampFrameIndex(indexOrOrigin, state.frames.length);
        targetOriginId = state.frames[targetIndex]?.originId;
      } else if (typeof indexOrOrigin === 'string') {
        targetOriginId = indexOrOrigin;
      }

      const nextStates = state.frameStates.map((st, idx) => {
        if (idx === targetIndex || (targetOriginId && state.frames[idx]?.originId === targetOriginId)) {
          return 'rendering';
        }
        return st;
      });

      return { frameStates: nextStates };
    });
  },

  markFrameRendered: (indexOrOrigin, thumbnailUrl, renderedFrame = null) => {
    set((state) => {
      if (state.frames.length === 0) return state;

      let targetOriginId = null;
      let targetIndex = -1;

      if (typeof indexOrOrigin === 'number') {
        targetIndex = clampFrameIndex(indexOrOrigin, state.frames.length);
        targetOriginId = state.frames[targetIndex]?.originId || String(targetIndex);
      } else if (typeof indexOrOrigin === 'string') {
        targetOriginId = indexOrOrigin;
        targetIndex = state.frames.findIndex((f) => f.originId === targetOriginId);
      }

      const nextThumbnails = { ...state.renderedThumbnails };
      const nextRenderedFrames = { ...state.renderedFrames };

      if (targetOriginId) {
        if (thumbnailUrl !== undefined) nextThumbnails[targetOriginId] = thumbnailUrl;
        if (renderedFrame) nextRenderedFrames[targetOriginId] = renderedFrame;
      }

      const nextStates = state.frameStates.map((st, idx) => {
        const matches = (idx === targetIndex) || (targetOriginId && state.frames[idx]?.originId === targetOriginId);
        if (matches) {
          if (thumbnailUrl !== undefined) nextThumbnails[idx] = thumbnailUrl;
          if (renderedFrame) nextRenderedFrames[idx] = renderedFrame;
          return 'done';
        }
        return st;
      });

      return {
        frameStates: nextStates,
        renderedThumbnails: nextThumbnails,
        renderedFrames: nextRenderedFrames,
      };
    });
  },

  /** Puts frames of this origin back to 'pending' if a lost render left them in 'rendering'. */
  markFramePendingIfRendering: (originId) => {
    set((state) => {
      if (!originId || state.frames.length === 0) return state;
      let changed = false;
      const nextStates = state.frameStates.map((st, idx) => {
        if (st === 'rendering' && state.frames[idx]?.originId === originId) {
          changed = true;
          return 'pending';
        }
        return st;
      });
      return changed ? { frameStates: nextStates } : state;
    });
  },

  markAllPending: () => {
    set((state) => ({
      frameStates: state.frames.map(() => 'pending'),
      renderedThumbnails: {},
      renderedFrames: {},
      renderGeneration: nextRenderGeneration(),
    }));
  },

  duplicateFrames: unlessExporting(get, (indices) => {
    set((state) => {
      const targets = toIndexList(indices, state.frames.length);
      if (!targets.length) return state;

      const insertPos = targets[targets.length - 1] + 1;
      const copies = targets.map((idx) => cloneFrame(state.frames[idx]));
      const nextFrames = [
        ...state.frames.slice(0, insertPos),
        ...copies,
        ...state.frames.slice(insertPos),
      ];

      return {
        frames: nextFrames,
        ...realignFrameCaches(state, nextFrames),
        currentFrameIndex: insertPos,
        selectedFrameIndices: copies.map((_, i) => insertPos + i),
        playbackDelay: clampDelay(nextFrames[insertPos]?.delay),
      };
    });
  }),

  /**
   * Deletes frames, always keeping at least one (frame 0 survives a delete of
   * everything). The current frame stays on the same frame when it survives,
   * otherwise moves to the frame that followed it (or the last one).
   */
  deleteFrames: unlessExporting(get, (indices) => {
    set((state) => {
      if (state.frames.length <= 1) return state;
      const targetSet = new Set(toIndexList(indices, state.frames.length));
      if (targetSet.size === 0) return state;
      if (targetSet.size >= state.frames.length) targetSet.delete(0);

      const nextFrames = [];
      let survivorsBeforeCurrent = 0;
      for (let i = 0; i < state.frames.length; i += 1) {
        if (targetSet.has(i)) continue;
        if (i < state.currentFrameIndex) survivorsBeforeCurrent += 1;
        nextFrames.push(state.frames[i]);
      }

      const nextCurrent = Math.min(survivorsBeforeCurrent, nextFrames.length - 1);

      return {
        frames: nextFrames,
        ...realignFrameCaches(state, nextFrames),
        currentFrameIndex: nextCurrent,
        selectedFrameIndices: [nextCurrent],
        playbackDelay: clampDelay(nextFrames[nextCurrent]?.delay),
      };
    });
  }),

  copyFrames: (indices) => {
    set((state) => {
      const targetIndices = toIndexList(indices, state.frames.length);
      if (targetIndices.length === 0) return state;
      return { clipboardFrames: targetIndices.map((idx) => cloneFrame(state.frames[idx])) };
    });
  },

  cutFrames: unlessExporting(get, (indices) => {
    const state = get();
    if (state.frames.length <= 1) return;
    const targetIndices = toIndexList(indices, state.frames.length);
    if (targetIndices.length === 0) return;

    // Clipboard first, so deleteFrames keeps the render cache of the cut origins.
    set({ clipboardFrames: targetIndices.map((idx) => cloneFrame(state.frames[idx])) });
    get().deleteFrames(targetIndices);
  }),

  /**
   * Inserts the clipboard frames before or after targetIndex. Every frame of
   * an animation must have the same size (the engine resizes the canvas per
   * frame and the GIF export needs one size), so frames copied from a source
   * of another size are rejected. Returns true when frames were pasted.
   */
  pasteFrames: unlessExporting(get, (targetIndex, position = 'after') => {
    const state = get();
    const clipboard = state.clipboardFrames || [];
    if (clipboard.length === 0 || state.frames.length === 0) return false;

    const reference = state.frames[0];
    const mismatch = clipboard.find((f) => f.width !== reference.width || f.height !== reference.height);
    if (mismatch) {
      notify(
        `CAN'T PASTE: COPIED FRAMES ARE ${mismatch.width}x${mismatch.height}, THIS ANIMATION IS ${reference.width}x${reference.height}.`,
        'warning',
      );
      return false;
    }

    const safeTarget = clampFrameIndex(targetIndex, state.frames.length);
    const insertPos = position === 'before' ? safeTarget : safeTarget + 1;
    const copies = clipboard.map(cloneFrame);
    const nextFrames = [
      ...state.frames.slice(0, insertPos),
      ...copies,
      ...state.frames.slice(insertPos),
    ];

    set({
      frames: nextFrames,
      ...realignFrameCaches(state, nextFrames),
      currentFrameIndex: insertPos,
      selectedFrameIndices: copies.map((_, i) => insertPos + i),
      playbackDelay: clampDelay(nextFrames[insertPos]?.delay),
    });
    return true;
  }),
}));

export default useGifStore;
