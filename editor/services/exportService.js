/**
 * exportService: the export workflow (preview, save, copy, camera shoots).
 *
 * exportStore holds the state (preview blob/URL/signature, busy action,
 * status line); utils/exportGif.js holds the rendering helpers. The page
 * only reads state and calls these functions.
 *
 * - A preview is valid only while its signature matches the current output
 *   (render job for stills, render generation + frames for GIFs, upscale).
 * - One action at a time: `busy` is set while generate / save / copy run.
 * - A GIF generation can be cancelled; the page cancels it on unmount.
 * - Errors are shown on the status line; messages with a duration clear
 *   themselves.
 * - start() / stop() (idempotent) attach the cross-store rule: a preview
 *   belongs to one source and is dropped when the source changes.
 */
import useImageStore from '../stores/media/imageStore';
import useGifStore from '../stores/media/gifStore';
import useExportStore, { sameSignature } from '../stores/ui/exportStore';
import { getOutputCanvas } from '../utils/canvasRegistry';

// The export helpers pull in the engine and the GIF encoder: they are loaded
// on first use, so starting this service from the app entry stays cheap.
const loadExportUtils = () => import('../utils/exportGif');

export const LIVE_PREVIEW_DELAY_MS = 250;

let statusTimer = null;
let abortController = null;
let unsubscribeSource = null;

/* -------------------------------------------------------------------------- */
/* Signatures                                                                  */
/* -------------------------------------------------------------------------- */

/** What an output looks like; a preview is valid only for the same signature. */
export function buildExportSignature({ isGifSource, upscale, renderJobId, generation, frames }) {
  return isGifSource
    ? { kind: 'gif', generation, frames, upscale }
    : { kind: 'still', renderJobId, upscale };
}

/** Signature of the output as it is right now. */
export function getCurrentSignature({ isGifSource, upscale }) {
  const gif = useGifStore.getState();
  return buildExportSignature({
    isGifSource,
    upscale,
    renderJobId: useImageStore.getState().lastRenderJobId,
    generation: gif.renderGeneration,
    frames: gif.frames,
  });
}

/** True when the stored preview was made from an output with this signature. */
export function isPreviewValidFor(signature) {
  const { previewUrl, previewSignature } = useExportStore.getState();
  return Boolean(previewUrl) && sameSignature(previewSignature, signature);
}

/* -------------------------------------------------------------------------- */
/* Status line                                                                 */
/* -------------------------------------------------------------------------- */

/** Shows a status line; messages with a duration clear themselves. */
export function showStatus(message, durationMs = 0) {
  if (statusTimer) clearTimeout(statusTimer);
  statusTimer = null;
  useExportStore.getState().setStatus(message);
  if (message && durationMs > 0) {
    statusTimer = setTimeout(() => {
      statusTimer = null;
      useExportStore.getState().setStatus(null);
    }, durationMs);
  }
}

export function clearStatus() {
  showStatus(null);
}

function errorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

export async function copyBlobToClipboard(blob) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('Clipboard write API is not available in this browser.');
  }
  await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
}

function getExportCanvasOrThrow() {
  const canvas = getOutputCanvas();
  if (!canvas) {
    throw new Error('No output to export yet. Process an image first.');
  }
  return canvas;
}

/** PNG of the current output at the given upscale. */
async function renderStillBlob(upscale) {
  const { canvasToBlob, createUpscaledCanvas } = await loadExportUtils();
  return canvasToBlob(createUpscaledCanvas(getExportCanvasOrThrow(), upscale));
}

/** The stored preview when it matches this signature, else null. */
function validPreviewBlob(signature) {
  return isPreviewValidFor(signature) ? useExportStore.getState().previewBlob : null;
}

/** Runs one busy action; returns false (doing nothing) when another one is running. */
async function runBusy(kind, fn) {
  const store = useExportStore.getState();
  if (store.busy) return false;
  store.setBusy(kind);
  try {
    await fn();
  } finally {
    useExportStore.getState().setBusy(null);
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* Preview                                                                     */
/* -------------------------------------------------------------------------- */

async function generateStillPreview(upscale, signature) {
  try {
    const outputCanvas = getExportCanvasOrThrow();
    const blob = await renderStillBlob(upscale);
    useExportStore.getState().setPreview(blob, signature, {
      width: outputCanvas.width * upscale,
      height: outputCanvas.height * upscale,
    });
    showStatus(null);
  } catch (error) {
    showStatus(errorMessage(error, 'Preview generation failed.'), 4000);
  }
}

async function generateGifPreview(upscale, signature) {
  const controller = new AbortController();
  abortController = controller;
  showStatus('RENDERING FRAMES: 0%');
  try {
    const { exportCurrentGif } = await loadExportUtils();
    controller.signal.throwIfAborted?.();
    const result = await exportCurrentGif({
      upscale,
      signal: controller.signal,
      onProgress: ({ phase, done, total }) => {
        if (controller.signal.aborted) return;
        if (phase === 'encode') showStatus('ENCODING GIF...');
        else showStatus(`RENDERING FRAMES: ${Math.round((done / total) * 100)}%`);
      },
    });
    // The export restarts by itself when settings change mid-way, so the blob
    // belongs to the generation it reports, not necessarily the one it started on.
    useExportStore.getState().setPreview(result.blob, { ...signature, generation: result.generation }, {
      width: result.width,
      height: result.height,
    });
    showStatus(null);
  } catch (error) {
    if (controller.silent) showStatus(null);
    else if (error?.name === 'AbortError') showStatus('EXPORT CANCELLED.', 2500);
    else showStatus(errorMessage(error, 'GIF preview generation failed.'), 5000);
  } finally {
    if (abortController === controller) abortController = null;
  }
}

/**
 * Renders the preview SAVE / COPY will use: a PNG at `upscale` for stills, the
 * whole animation for GIF sources (cancellable with cancelGeneration()).
 */
export function generatePreview({ isGifSource, upscale }) {
  const signature = getCurrentSignature({ isGifSource, upscale });
  return runBusy('generate', () => (isGifSource
    ? generateGifPreview(upscale, signature)
    : generateStillPreview(upscale, signature)));
}

/**
 * Aborts a GIF generation in progress. With `silent`, no "cancelled"
 * message is shown (used when the export page closes).
 */
export function cancelGeneration({ silent = false } = {}) {
  if (!abortController) return;
  if (silent) abortController.silent = true;
  abortController.abort();
}

/**
 * Live preview (stills only): refreshes the PNG preview of render
 * `renderJobId` once the page is idle. Returns a cancel function.
 */
export function scheduleLivePreview(renderJobId) {
  let canceled = false;
  let idleHandle = null;
  const signature = { kind: 'still', renderJobId, upscale: 1 };

  const generate = async () => {
    try {
      const outputCanvas = getOutputCanvas();
      if (!outputCanvas || canceled) return;
      const { canvasToBlob } = await loadExportUtils();
      const blob = await canvasToBlob(outputCanvas);
      if (!canceled) {
        useExportStore.getState().setPreview(blob, signature, {
          width: outputCanvas.width,
          height: outputCanvas.height,
        });
      }
    } catch {
      // A render replaced the canvas meanwhile; the next run will catch up.
    }
  };

  const timer = setTimeout(() => {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      idleHandle = window.requestIdleCallback(() => { void generate(); }, { timeout: 1000 });
    } else {
      void generate();
    }
  }, LIVE_PREVIEW_DELAY_MS);

  return () => {
    canceled = true;
    clearTimeout(timer);
    if (idleHandle !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandle);
    }
  };
}

/* -------------------------------------------------------------------------- */
/* Save / copy                                                                 */
/* -------------------------------------------------------------------------- */

/** Saves the output: the generated GIF, or a PNG (the valid preview when there is one). */
export function save({ isGifSource, upscale, baseName }) {
  const signature = getCurrentSignature({ isGifSource, upscale });
  return runBusy('save', async () => {
    try {
      const { downloadBlob } = await loadExportUtils();
      if (isGifSource) {
        const blob = validPreviewBlob(signature);
        if (!blob) throw new Error('Generate the GIF before saving.');
        downloadBlob(blob, `${baseName}.gif`);
        showStatus('GIF EXPORTED.', 2500);
      } else {
        showStatus('SAVING...');
        const blob = validPreviewBlob(signature) || await renderStillBlob(upscale);
        downloadBlob(blob, `${baseName}.png`);
        showStatus('PNG EXPORTED.', 2500);
      }
    } catch (error) {
      showStatus(errorMessage(error, 'Save failed.'), 4000);
    }
  });
}

/** Copies a PNG to the clipboard (for GIF sources: the current frame). */
export function copy({ isGifSource, upscale }) {
  const signature = getCurrentSignature({ isGifSource, upscale });
  return runBusy('copy', async () => {
    try {
      showStatus('COPYING TO CLIPBOARD...');
      // Clipboards take PNG only: for GIFs this copies the current frame.
      const blob = (!isGifSource && validPreviewBlob(signature)) || await renderStillBlob(upscale);
      await copyBlobToClipboard(blob);
      showStatus(isGifSource ? 'CURRENT FRAME COPIED TO CLIPBOARD.' : 'COPIED TO CLIPBOARD!', 2500);
    } catch (error) {
      showStatus(errorMessage(error, 'Copy failed.'), 4000);
    }
  });
}

async function shootBlob(shoot, upscale) {
  const { canvasToBlob, createUpscaledCanvas } = await loadExportUtils();
  if (shoot.canvas) return canvasToBlob(createUpscaledCanvas(shoot.canvas, upscale));
  const response = await fetch(shoot.dataUrl);
  return response.blob();
}

/** Downloads a camera shoot as PNG. */
export async function saveShoot(shoot, { upscale = 1 } = {}) {
  try {
    const { downloadBlob } = await loadExportUtils();
    downloadBlob(await shootBlob(shoot, upscale), `${shoot.name}.png`);
    showStatus('PHOTO SAVED.', 2500);
  } catch (error) {
    showStatus(errorMessage(error, 'Save photo failed.'), 4000);
  }
}

/** Copies a camera shoot to the clipboard as PNG. */
export async function copyShoot(shoot, { upscale = 1 } = {}) {
  try {
    await copyBlobToClipboard(await shootBlob(shoot, upscale));
    showStatus('PHOTO COPIED TO CLIPBOARD.', 2500);
  } catch (error) {
    showStatus(errorMessage(error, 'Copy photo failed.'), 4000);
  }
}

/* -------------------------------------------------------------------------- */
/* Lifecycle                                                                   */
/* -------------------------------------------------------------------------- */

/** Called when the export page closes: cancels a GIF export and hides the status. */
export function releasePage() {
  cancelGeneration({ silent: true });
  clearStatus();
}

/** Starts dropping the preview (and its memory) when the source changes. Idempotent. */
export function start() {
  if (unsubscribeSource) return;
  unsubscribeSource = useImageStore.subscribe((state, prev) => {
    if (state.sourceImg !== prev.sourceImg && useExportStore.getState().previewUrl) {
      useExportStore.getState().clearPreview();
    }
  });
}

/** Idempotent. */
export function stop() {
  if (!unsubscribeSource) return;
  unsubscribeSource();
  unsubscribeSource = null;
}
