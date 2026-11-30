/**
 * Rendered pixels of animation frames, keyed by originId.
 *
 * This is deliberately NOT part of a zustand store: entries are megabytes of
 * RGBA data that no component renders, so keeping them in reactive state only
 * cost copies and notifications. gifStore keeps the small, reactive part
 * (renderStatus and thumbnails per origin) and keeps this cache in step with
 * it: an origin is 'done' only while this cache holds its pixels.
 *
 * Frames that share an originId (duplicates, pasted copies) share one entry.
 */
const entries = new Map();

const frameRenderCache = {
  /** @returns {{ width: number, height: number, pixels: Uint8ClampedArray, referencePixels?: Uint8ClampedArray|null, uniqueColors?: number } | undefined} */
  get(originId) {
    return originId ? entries.get(originId) : undefined;
  },

  has(originId) {
    return Boolean(originId) && entries.has(originId);
  },

  set(originId, entry) {
    if (!originId || !entry?.pixels?.length) return false;
    entries.set(originId, entry);
    return true;
  },

  delete(originId) {
    entries.delete(originId);
  },

  clear() {
    entries.clear();
  },

  /** Drops every entry whose origin is not in `keep`. */
  prune(keep) {
    for (const originId of entries.keys()) {
      if (!keep.has(originId)) entries.delete(originId);
    }
  },

  get size() {
    return entries.size;
  },
};

export default frameRenderCache;
