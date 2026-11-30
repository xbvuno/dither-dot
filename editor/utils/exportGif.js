/**
 * Export of the dithered output (GIF animations and upscaled stills).
 *
 * GIF export reads each frame's cached render from the engine instead of
 * stepping the visible frame and waiting for the viewer: playback, the
 * viewport and the timeline selection are left alone, and frames that are
 * not rendered yet are rendered in the background first.
 *
 * While a GIF export runs, gifStore.exporting is true (timeline edits are
 * ignored) and a TASK.EXPORT task is open.
 */
import { encode } from 'modern-gif';
import gifWorkerUrl from 'modern-gif/dist/worker.js?url';
import useGifStore from '../stores/media/gifStore';
import { ditherEngine } from '../engine/DitherEngine';
import { TASK, beginTask, endTask } from '../stores/ui/taskStore';

/** Largest side of an exported image or GIF frame, in pixels. */
export const MAX_EXPORT_SIDE = 8192;
/** Largest exported still, in pixels (well below browser canvas limits). */
export const MAX_EXPORT_PIXELS = 8192 * 8192;
/** Memory budget for the raw frames handed to the GIF encoder. */
export const MAX_GIF_EXPORT_BYTES = 512 * 1024 * 1024;
export const MAX_UPSCALE = 10;

const FRAME_TIMEOUT_MS = 30000;
const MAX_RESTARTS = 3;

export function normalizeUpscale(upscale) {
  return Math.max(1, Math.min(MAX_UPSCALE, Math.floor(Number(upscale) || 1)));
}

/** Highest upscale factor that keeps the export within the size and memory limits. */
export function getMaxUpscale(width, height, frameCount = 1) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const frames = Math.max(1, Number(frameCount) || 1);
  let factor = MAX_UPSCALE;
  while (factor > 1 && !isExportSizeAllowed(w, h, factor, frames)) factor -= 1;
  return factor;
}

function isExportSizeAllowed(width, height, factor, frameCount) {
  const w = width * factor;
  const h = height * factor;
  if (w > MAX_EXPORT_SIDE || h > MAX_EXPORT_SIDE || w * h > MAX_EXPORT_PIXELS) return false;
  if (frameCount > 1 && w * h * 4 * frameCount > MAX_GIF_EXPORT_BYTES) return false;
  return true;
}

/** Throws a readable error when the requested export would be too large. */
export function assertExportSize(width, height, upscale, frameCount = 1) {
  const factor = normalizeUpscale(upscale);
  if (isExportSizeAllowed(width, height, factor, frameCount)) return;
  const max = getMaxUpscale(width, height, frameCount);
  const what = frameCount > 1 ? `${frameCount} frames at ${width * factor} x ${height * factor}` : `${width * factor} x ${height * factor}`;
  throw new Error(`EXPORT TOO LARGE (${what}). USE UPSCALE ${max}X OR LESS.`);
}

/** Copies a canvas onto a new one, scaled by an integer factor without smoothing. */
export function createUpscaledCanvas(sourceCanvas, upscale = 1) {
  const factor = normalizeUpscale(upscale);
  if (factor === 1) return sourceCanvas;
  assertExportSize(sourceCanvas.width, sourceCanvas.height, factor);

  const nextCanvas = document.createElement('canvas');
  nextCanvas.width = Math.max(1, Math.floor(sourceCanvas.width * factor));
  nextCanvas.height = Math.max(1, Math.floor(sourceCanvas.height * factor));

  const ctx = nextCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sourceCanvas, 0, 0, nextCanvas.width, nextCanvas.height);
  return nextCanvas;
}

export function canvasToBlob(canvas, type = 'image/png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas export failed.'));
    }, type);
  });
}

/** Triggers a browser download of a blob. */
export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Some browsers start the download asynchronously; keep the URL alive briefly.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function isAbortError(error) {
  return error?.name === 'AbortError';
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new DOMException('Export cancelled.', 'AbortError');
  }
}

function readFramePixels(cachedFrame, factor) {
  const canvas = createUpscaledCanvas(ditherEngine.composeExportFrame(cachedFrame), factor);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Unable to read rendered output for GIF export.');
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data };
}

/** Collects every frame once. Returns null if the settings changed meanwhile (caller restarts). */
async function collectFrames(frames, factor, { signal, onProgress }) {
  const generation = useGifStore.getState().renderGeneration;
  const encodedFrames = [];
  let width = 0;
  let height = 0;

  for (let index = 0; index < frames.length; index += 1) {
    throwIfAborted(signal);
    const cached = await ditherEngine.waitForRenderedFrame(index, { signal, timeoutMs: FRAME_TIMEOUT_MS });

    const state = useGifStore.getState();
    if (state.frames !== frames) throw new Error('The frames changed while exporting.');
    if (state.renderGeneration !== generation) return null;

    if (index === 0) {
      assertExportSize(cached.width, cached.height, factor, frames.length);
    }
    const captured = readFramePixels(cached, factor);
    if (index > 0 && (captured.width !== width || captured.height !== height)) {
      // Output size changed between frames: settings changed mid-export.
      return null;
    }
    width = captured.width;
    height = captured.height;

    encodedFrames.push({
      data: captured.data,
      delay: Math.max(20, Number(frames[index]?.delay) || 100),
    });
    onProgress?.({ phase: 'render', done: index + 1, total: frames.length });
  }

  return { width, height, encodedFrames, generation };
}

/**
 * Renders the current animation into a GIF.
 * Resolves with { blob, width, height, generation }, where generation is the
 * gifStore.renderGeneration the frames were rendered with.
 * @param {{ upscale?: number, signal?: AbortSignal, onProgress?: (p: {phase: string, done: number, total: number}) => void }} options
 */
export async function exportCurrentGif({ upscale = 1, signal, onProgress } = {}) {
  const store = useGifStore.getState();
  const frames = store.frames;
  if ((frames?.length || 0) <= 1) {
    throw new Error('GIF EXPORT REQUIRES A MULTI-FRAME SOURCE.');
  }
  if (store.exporting) {
    throw new Error('AN EXPORT IS ALREADY RUNNING.');
  }

  const factor = normalizeUpscale(upscale);
  const wasPlaying = store.playing;
  const taskId = beginTask(TASK.EXPORT, 'gif export');

  try {
    // Paused playback leaves the worker free for the frames the export needs.
    store.setPlaying(false);
    store.setExporting(true);

    let collected = null;
    for (let attempt = 0; attempt < MAX_RESTARTS && !collected; attempt += 1) {
      collected = await collectFrames(frames, factor, { signal, onProgress });
    }
    if (!collected) {
      throw new Error('Settings kept changing during export. Try again.');
    }

    throwIfAborted(signal);
    onProgress?.({ phase: 'encode', done: 0, total: 1 });
    const output = await encode({
      workerUrl: gifWorkerUrl,
      width: collected.width,
      height: collected.height,
      looped: true,
      loopCount: Number(useGifStore.getState().loopCount) || 0,
      frames: collected.encodedFrames,
    });
    throwIfAborted(signal);
    onProgress?.({ phase: 'encode', done: 1, total: 1 });

    return {
      blob: new Blob([output], { type: 'image/gif' }),
      width: collected.width,
      height: collected.height,
      generation: collected.generation,
    };
  } finally {
    const current = useGifStore.getState();
    current.setExporting(false);
    // Only resume if the source is still the one we paused.
    if (wasPlaying && current.frames === frames) current.setPlaying(true);
    endTask(taskId);
  }
}
