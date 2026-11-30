/**
 * mediaService: the one place that changes the editor's source media.
 *
 * Every entry point (file picker, drop, paste, presets, history, random,
 * video dialog, webcam) goes through here, so the rules live in one spot:
 *
 * - Each load gets a request token. Starting a new load supersedes the old
 *   one: a superseded load never writes to any store, whatever it was doing.
 * - Loading state is a task in the taskStore owned by the request, so one
 *   flow finishing can never hide the spinner of another flow.
 * - Source changes are committed atomically (webcam, frames and source are
 *   updated together, in the order the engine expects).
 * - Failures are reported to the user with notify(); nothing fails silently.
 */
import useImageStore, { DEFAULT_IMAGE_STATE, fetchAutoDefaultImage } from '../stores/media/imageStore';
import useGifStore from '../stores/media/gifStore';
import useWebcamStore, { WEBCAM_SOURCE } from '../stores/media/webcamStore';
import useGalleryStore from '../stores/data/galleryStore';
import { notify } from '../stores/ui/popupStore';
import { TASK, beginTask, endTask } from '../stores/ui/taskStore';
import {
  validateImageFile,
  stripExtension,
  isVideoFile,
  isGifFile,
  getImageDimensions,
  LARGE_IMAGE_THRESHOLD,
} from '../utils/importUtils';

let latestToken = 0;
/** The request currently allowed to write; superseded requests release their tasks at once. */
let activeRequest = null;

/** Thrown internally when a newer load replaced this one. Never shown to the user. */
class SupersededError extends Error {
  constructor() {
    super('superseded');
    this.name = 'SupersededError';
  }
}

function startRequest(taskKind = TASK.IMPORT, label = '') {
  activeRequest?.finish();
  const token = ++latestToken;
  const taskId = beginTask(taskKind, label);
  const request = {
    token,
    isCurrent: () => token === latestToken,
    /** Throws if a newer load started; call after every await. */
    assertCurrent: () => {
      if (token !== latestToken) throw new SupersededError();
    },
    addTask: (kind) => {
      if (token !== latestToken) return null;
      const id = beginTask(kind, label);
      request.extraTasks.push(id);
      return id;
    },
    extraTasks: [],
    finish: () => {
      endTask(taskId);
      request.extraTasks.forEach(endTask);
      request.extraTasks = [];
      if (activeRequest === request) activeRequest = null;
    },
  };
  activeRequest = request;
  return request;
}

/** Cancels any load in flight (e.g. before starting the webcam) and hides its spinners. */
export function cancelPendingLoads() {
  activeRequest?.finish();
  latestToken += 1;
}

async function runRequest(label, fn, { taskKind = TASK.IMPORT, errorMessage = 'Media import failed.' } = {}) {
  const request = startRequest(taskKind, label);
  try {
    return await fn(request);
  } catch (error) {
    if (error instanceof SupersededError || !request.isCurrent()) {
      return { status: 'superseded' };
    }
    console.error(`[mediaService] ${label} failed:`, error);
    notify(error instanceof Error && error.message ? error.message : errorMessage, 'error');
    return { status: 'error', error };
  } finally {
    request.finish();
  }
}

/* -------------------------------------------------------------------------- */
/* Commit helpers: the only functions that write the source.                  */
/* -------------------------------------------------------------------------- */

function stopWebcamIfActive() {
  const webcam = useWebcamStore.getState();
  if (webcam.active || webcam.starting) {
    webcam.stopWebcam();
  }
}

function commitStill(src, name, kind) {
  stopWebcamIfActive();
  useGifStore.getState().clearFrames();
  useImageStore.getState().setSource(src, name, kind);
}

function commitAnimation(frames, loop, firstFrameSrc, name, options = {}) {
  stopWebcamIfActive();
  // Frames first: the engine picks them up when the new source initializes.
  const gif = useGifStore.getState();
  gif.setFrames(frames, loop, options);
  gif.setPlaying(true);
  useImageStore.getState().setSource(firstFrameSrc, name, 'imported');
}

/* -------------------------------------------------------------------------- */
/* Small async helpers                                                         */
/* -------------------------------------------------------------------------- */

export function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read the file.'));
    reader.readAsDataURL(blob);
  });
}

async function fetchBlob(src, what = 'media') {
  const response = await fetch(src);
  if (!response.ok) throw new Error(`Failed to load ${what} (HTTP ${response.status}).`);
  return response.blob();
}

async function decodeGif(blob, request) {
  request.addTask(TASK.DECODE);
  const { decodeGifWithWorker } = await import('../utils/gifDecodeUtils');
  const decoded = await decodeGifWithWorker(blob);
  request.assertCurrent();
  if (!decoded.frames.length) throw new Error('This GIF has no frames.');
  return decoded;
}

async function firstFrameDataUrl(frames) {
  const { rgbaFrameToPngBlob } = await import('../utils/gifDecodeUtils');
  const blob = await rgbaFrameToPngBlob(frames[0]);
  return readBlobAsDataUrl(blob);
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Inspects user files and either imports them or asks the UI for a decision.
 * Returns one of:
 *  { status: 'done' } | { status: 'superseded' } | { status: 'error' }
 *  { status: 'needs-video-dialog', file, name }
 *  { status: 'needs-size-confirmation', blob, name, dimensions }
 */
export async function importFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0) return { status: 'done' };
  if (files.length > 1) return importImageSequence(files);

  const file = files[0];
  const name = stripExtension(file.name || 'imported-image').toUpperCase();

  if (isVideoFile(file)) {
    if (typeof window.VideoDecoder === 'undefined') {
      notify('Your browser does not support video import (VideoDecoder is unavailable).', 'error');
      return { status: 'error' };
    }
    return { status: 'needs-video-dialog', file, name };
  }

  return runRequest('import file', async (request) => {
    await validateImageFile(file);
    request.assertCurrent();

    const dimensions = await getImageDimensions(file).catch(() => null);
    request.assertCurrent();
    // LARGE_IMAGE_THRESHOLD is a pixel count (e.g. 1920*1080), not a side length.
    if (dimensions && dimensions.width * dimensions.height > LARGE_IMAGE_THRESHOLD) {
      return { status: 'needs-size-confirmation', blob: file, name, dimensions };
    }

    await importBlobInRequest(request, file, name);
    return { status: 'done' };
  });
}

/** Imports a blob that already passed validation (e.g. after the large-image dialog). */
export function importBlob(blob, name) {
  return runRequest('import blob', async (request) => {
    await importBlobInRequest(request, blob, name);
    return { status: 'done' };
  });
}

async function importBlobInRequest(request, blob, name) {
  const gallery = useGalleryStore.getState();

  if (isGifFile(blob) || name?.toLowerCase().endsWith('.gif')) {
    const decoded = await decodeGif(blob, request);
    const previewSrc = await firstFrameDataUrl(decoded.frames);
    request.assertCurrent();
    commitAnimation(decoded.frames, decoded.loop, previewSrc, name);

    const gifDataUrl = await readBlobAsDataUrl(blob);
    if (request.isCurrent()) gallery.pushGifHistory(previewSrc, name, gifDataUrl);
    return;
  }

  // Stills (including animated WebP, which renders as its first frame) are
  // stored as plain images, so re-opening them never goes through GIF decoding.
  const dataUrl = await readBlobAsDataUrl(blob);
  request.assertCurrent();
  commitStill(dataUrl, name, 'imported');
  gallery.pushHistory(dataUrl, name);
}

/** Imports several images as an animation sequence. */
export function importImageSequence(files) {
  return runRequest('import sequence', async (request) => {
    request.addTask(TASK.DECODE);
    const images = files.filter((file) => !isVideoFile(file));
    if (images.length !== files.length) {
      notify('Videos cannot be part of an image sequence; they were skipped.', 'warning');
    }
    if (images.length === 0) throw new Error('No images to import.');

    const { loadImagesAsFrames } = await import('../utils/videoDecodeUtils');
    const result = await loadImagesAsFrames(images);
    request.assertCurrent();
    if (!result.frames.length) throw new Error('No valid frames could be read from these images.');

    const name = `${stripExtension(images[0].name).toUpperCase()} (${images.length} FRAMES)`;
    const previewSrc = await firstFrameDataUrl(result.frames);
    request.assertCurrent();
    commitAnimation(result.frames, 0, previewSrc, name);
    useGalleryStore.getState().pushGifHistory(previewSrc, name, previewSrc);
    return { status: 'done' };
  });
}

/** Commits frames extracted by the video dialog. */
export function importVideoFrames(frames, name, options = {}) {
  return runRequest('import video', async (request) => {
    if (!Array.isArray(frames) || frames.length === 0) throw new Error('No frames were extracted from the video.');
    const previewSrc = await firstFrameDataUrl(frames);
    request.assertCurrent();
    commitAnimation(frames, 0, previewSrc, name, options);
    useGalleryStore.getState().pushHistory(previewSrc, name);
    return { status: 'done' };
  }, { errorMessage: 'Failed to finalize video import.' });
}

/** Selects a gallery preset (still or animated). */
export function selectPreset(preset) {
  const isGifPreset = Boolean(preset?.isGif || preset?.src?.toLowerCase?.().endsWith('.gif'));
  if (!isGifPreset) {
    cancelPendingLoads();
    commitStill(preset.src, preset.name, 'preset');
    return Promise.resolve({ status: 'done' });
  }

  return runRequest('preset', async (request) => {
    const blob = await fetchBlob(preset.src, 'preset GIF');
    request.assertCurrent();
    const decoded = await decodeGif(blob, request);
    const previewSrc = await firstFrameDataUrl(decoded.frames);
    request.assertCurrent();
    commitAnimation(decoded.frames, decoded.loop, previewSrc, preset.name);
    return { status: 'done' };
  }, { errorMessage: 'Failed to load the preset GIF.' });
}

/** Re-opens an item from the recent imports list. */
export function selectHistoryItem(item) {
  if (item?.kind !== 'gif' || !item.gifDataUrl) {
    cancelPendingLoads();
    commitStill(item.src, item.name, 'imported');
    return Promise.resolve({ status: 'done' });
  }

  return runRequest('history item', async (request) => {
    const blob = await fetchBlob(item.gifDataUrl, 'saved GIF');
    request.assertCurrent();

    if (!isGifFile(blob)) {
      // Older entries stored animated WebP under the GIF kind: open them as stills.
      commitStill(item.src, item.name, 'imported');
      return { status: 'done' };
    }

    const decoded = await decodeGif(blob, request);
    const previewSrc = await firstFrameDataUrl(decoded.frames);
    request.assertCurrent();
    commitAnimation(decoded.frames, decoded.loop, previewSrc, item.name);
    return { status: 'done' };
  }, { errorMessage: 'This saved item could not be opened.' });
}

/** Starts the camera and makes it the source. Reports permission errors. */
export async function startCamera() {
  cancelPendingLoads();
  const webcam = useWebcamStore.getState();
  await webcam.startWebcam();
  const state = useWebcamStore.getState();
  if (!state.active) {
    if (state.error) notify(state.error, 'error');
    return { status: 'error' };
  }
  useGifStore.getState().clearFrames();
  useImageStore.getState().setSource(WEBCAM_SOURCE, 'CAMERA', 'webcam');
  return { status: 'done' };
}

/** Stops the camera and goes back to the default image. */
export function stopCamera() {
  useWebcamStore.getState().stopWebcam();
  resetToDefault();
}

/** Back to the bundled placeholder, then try to swap in a fresh random photo. */
export function resetToDefault() {
  cancelPendingLoads();
  commitStill(DEFAULT_IMAGE_STATE.sourceImg, DEFAULT_IMAGE_STATE.sourceName, DEFAULT_IMAGE_STATE.sourceKind);
  void fetchAutoDefaultImage();
}
