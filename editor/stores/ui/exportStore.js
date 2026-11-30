import { create } from 'zustand';
import useImageStore from '../media/imageStore';

/**
 * The export preview: the blob that SAVE / COPY will use, its object URL and
 * the signature of the output it was made from. The preview is valid only
 * while the signature still matches the current output (see ExportPage).
 *
 * Object URLs are revoked as soon as a preview is replaced or cleared.
 */
const useExportStore = create((set, get) => ({
  previewBlob: null,
  previewUrl: null,
  previewSignature: null,
  previewWidth: 0,
  previewHeight: 0,

  setPreview: (blob, signature, { width = 0, height = 0 } = {}) => {
    const previous = get().previewUrl;
    const url = blob ? URL.createObjectURL(blob) : null;
    set({
      previewBlob: blob || null,
      previewUrl: url,
      previewSignature: blob ? signature : null,
      previewWidth: width,
      previewHeight: height,
    });
    if (previous) URL.revokeObjectURL(previous);
  },

  clearPreview: () => get().setPreview(null, null),
}));

/** True when both signatures describe the same output. */
export function sameSignature(a, b) {
  if (!a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

// A preview belongs to one source: drop it (and its memory) when the source changes.
useImageStore.subscribe((state, prev) => {
  if (state.sourceImg !== prev.sourceImg && useExportStore.getState().previewUrl) {
    useExportStore.getState().clearPreview();
  }
});

export default useExportStore;
