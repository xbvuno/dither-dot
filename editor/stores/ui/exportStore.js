import { create } from 'zustand';

/**
 * The export preview: the blob that SAVE / COPY will use, its object URL and
 * the signature of the output it was made from, plus the export page's busy
 * action and status line. The preview is valid only while the signature
 * still matches the current output. The workflow that fills this state
 * (generate, save, copy, invalidation on source change) is
 * services/exportService.js.
 *
 * Object URLs are revoked as soon as a preview is replaced or cleared.
 */
const LIVE_PREVIEW_STORAGE_KEY = 'dither-dot:export-live-preview';

function readStoredLivePreview() {
  try {
    const val = localStorage.getItem(LIVE_PREVIEW_STORAGE_KEY);
    return val !== null ? val === 'true' : true;
  } catch {
    return true;
  }
}

const useExportStore = create((set, get) => ({
  /** LIVE PREVIEW toggle (stills only); shared by ExportPage and PinnedPage. */
  livePreview: readStoredLivePreview(),
  setLivePreview: (value) => {
    const next = Boolean(value);
    set({ livePreview: next });
    try {
      localStorage.setItem(LIVE_PREVIEW_STORAGE_KEY, String(next));
    } catch {
      // Storage unavailable: the toggle still works for this session.
    }
  },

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

  /** Running export action: null | 'generate' | 'save' | 'copy'. */
  busy: null,
  setBusy: (busy) => set({ busy: busy || null }),

  /** Status line shown under the export buttons (null when hidden). */
  status: null,
  setStatus: (status) => set({ status: status || null }),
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

export default useExportStore;
