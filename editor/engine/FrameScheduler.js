import useDitherStore from '../stores/engine/ditherStore';
import useGifStore, { getFrameStatus, getRenderedFrame } from '../stores/media/gifStore';
import useSizeStore from '../stores/media/sizeStore';
import { registerPaletteReference, registerRenderSnapshot } from '../utils/canvasRegistry';
import { getTargetDisplaySize } from '../utils/shaderHelpers';

/**
 * Index of the next frame the background renderer should do, or -1 when no
 * frame is pending. An export waiting on a frame (priorityFrameIndex) goes
 * first; otherwise the search starts from the visible frame and wraps around.
 */
export function findNextPendingFrame(gifState, priorityFrameIndex = null) {
  const totalFrames = gifState.frames.length;
  // An export waiting on a frame goes first; otherwise start from the visible frame.
  const startIndex = Number.isInteger(priorityFrameIndex) ? priorityFrameIndex : gifState.currentFrameIndex;
  const currentActiveIndex = Math.max(0, Math.min(totalFrames - 1, Number(startIndex) || 0));

  for (let offset = 0; offset < totalFrames; offset++) {
    const idx = (currentActiveIndex + offset) % totalFrames;
    if (getFrameStatus(gifState, idx) === 'pending') {
      return idx;
    }
  }
  return -1;
}

/**
 * Multi-frame (GIF / video / image sequence) sources: shows the current frame
 * (swapSourceFrame), renders the other frames in the background when the
 * main thread is idle, and lets the exporter wait for a given frame.
 */
export class FrameScheduler {
  constructor(engine) {
    this.engine = engine;

    this.idleRenderTimer = null;
    // Bumped by markGifFramesPending: idle results of an older generation are stale.
    this.idleGeneration = 0;
    this.priorityFrameIndex = null;
  }

  /** True while background rendering must not start (busy, queued work, webcam...). */
  isBackgroundRenderBlocked() {
    const engine = this.engine;
    return engine.disposed || !engine.workerClient.worker || engine.pipeline.activeJobs > 0 || engine.pipeline.processingQueued || engine.isWebcamMode;
  }

  swapSourceFrame(frameIndex) {
    const engine = this.engine;
    const surface = engine.surface;
    const gifState = useGifStore.getState();
    const frame = gifState.frames?.[frameIndex];
    if (!frame || !frame.width || !frame.height || !frame.pixels) return;

    const currentSize = useSizeStore.getState().size;
    if (!currentSize || currentSize.width !== frame.width || currentSize.height !== frame.height) {
      useSizeStore.getState().setSize({ width: frame.width, height: frame.height }, { resetCustom: false });
      const displaySize = getTargetDisplaySize();
      surface.applyDisplaySize(displaySize.width, displaySize.height);
    }

    // Always update raw frameSourceCanvas so activeSource and splitOverlayImage point to the current frame
    const needsFreshCanvas =
      !surface.frameSourceCanvas ||
      !surface.frameSourceCtx ||
      surface.frameSourceCanvas.width !== frame.width ||
      surface.frameSourceCanvas.height !== frame.height;

    if (needsFreshCanvas) {
      surface.frameSourceCanvas = document.createElement('canvas');
      surface.frameSourceCanvas.width = frame.width;
      surface.frameSourceCanvas.height = frame.height;
      surface.frameSourceCtx = surface.frameSourceCanvas.getContext('2d');
    }

    if (surface.frameSourceCtx && surface.frameSourceCanvas) {
      surface.frameSourceCtx.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0);
      engine.activeSource = surface.frameSourceCanvas;
      surface.splitOverlayImage = surface.frameSourceCanvas;
    }

    const cachedFrame = getRenderedFrame(gifState, frameIndex);
    const shouldForceRefresh = engine.pipeline.pendingPaletteRefresh;

    if (cachedFrame) {
      const cachedPixels = cachedFrame.pixels instanceof Uint8ClampedArray
        ? cachedFrame.pixels
        : new Uint8ClampedArray(cachedFrame.pixels || []);

      if (cachedPixels.length > 0) {
        surface.updateOutputTexture(cachedPixels, cachedFrame.width, cachedFrame.height);
        surface.outputMode = useDitherStore.getState().enabled ? 'dither' : 'clean';
        surface.outputReady = true;

        if (cachedFrame.referencePixels) {
          registerPaletteReference({
            width: cachedFrame.width,
            height: cachedFrame.height,
            pixels: cachedFrame.referencePixels,
          });
        } else if (frame.pixels) {
          registerPaletteReference({
            width: frame.width,
            height: frame.height,
            pixels: frame.pixels,
          });
        }

        registerRenderSnapshot({
          uniqueColors: cachedFrame.uniqueColors ?? 0,
          originalUniqueColors: engine.originalUniqueColors,
        });

        surface.syncVisibleLayer();

        const worker = engine.workerClient.worker;
        if (worker) {
          const pixelsCopy = new Uint8ClampedArray(cachedPixels);
          worker.postMessage({
            type: 'drawFrame',
            pixels: pixelsCopy.buffer,
            width: cachedFrame.width,
            height: cachedFrame.height,
            watermarkEnabled: engine.watermarkEnabled,
          }, [pixelsCopy.buffer]);
        }

        if (shouldForceRefresh) {
          engine.pipeline.queueProcessing(true);
        } else {
          this.scheduleIdleFrameRender();
        }

        return;
      }
    }

    // Otherwise, frame needs to be rendered by worker
    if (frame.pixels) {
      registerPaletteReference({
        width: frame.width,
        height: frame.height,
        pixels: frame.pixels,
      });
    }

    if (engine.previewingOriginal) {
      surface.syncVisibleLayer();
    }

    engine.pipeline.queueProcessing(false);
  }

  cancelIdleFrameRender() {
    if (this.idleRenderTimer !== null) {
      if (typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(this.idleRenderTimer);
      } else {
        clearTimeout(this.idleRenderTimer);
      }
      this.idleRenderTimer = null;
    }
  }

  scheduleIdleFrameRender() {
    this.cancelIdleFrameRender();
    if (this.isBackgroundRenderBlocked()) {
      return;
    }

    const gifState = useGifStore.getState();
    if (!gifState.frames || gifState.frames.length <= 1) {
      return;
    }

    const pendingIndex = findNextPendingFrame(gifState, this.priorityFrameIndex);

    if (pendingIndex === -1) {
      return;
    }

    // The timeout keeps background renders (and exports) moving on a busy main thread.
    const scheduleFn = typeof requestIdleCallback === 'function'
      ? (cb) => requestIdleCallback(cb, { timeout: 250 })
      : (cb) => setTimeout(cb, 40);
    this.idleRenderTimer = scheduleFn(() => {
      this.idleRenderTimer = null;
      void this.runIdleFrameRender(pendingIndex);
    });
  }

  async runIdleFrameRender(frameIndex) {
    const engine = this.engine;
    if (this.isBackgroundRenderBlocked()) {
      return;
    }

    const gifState = useGifStore.getState();
    const frame = gifState.frames?.[frameIndex];
    // Status is per origin, so a duplicate of a rendered frame is never pending.
    if (!frame || !frame.pixels || getFrameStatus(gifState, frameIndex) !== 'pending') {
      return;
    }

    const generationAtStart = this.idleGeneration;
    const worker = engine.workerClient.worker;

    let sourceBitmap;
    try {
      const offCanvas = document.createElement('canvas');
      offCanvas.width = frame.width;
      offCanvas.height = frame.height;
      const ctx = offCanvas.getContext('2d');
      if (!ctx) return;
      ctx.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0);
      sourceBitmap = await createImageBitmap(offCanvas);
    } catch {
      return;
    }

    if (
      engine.disposed ||
      engine.workerClient.worker !== worker ||
      this.idleGeneration !== generationAtStart ||
      engine.pipeline.activeJobs > 0 ||
      engine.pipeline.processingQueued
    ) {
      sourceBitmap?.close?.();
      return;
    }

    const latestState = useGifStore.getState();
    if (latestState.frames?.[frameIndex] !== frame || getFrameStatus(latestState, frameIndex) !== 'pending') {
      sourceBitmap?.close?.();
      return;
    }

    const ditherState = useDitherStore.getState();
    const job = engine.workerClient.createJob('idle', {
      worker,
      frameIndex,
      refreshPalette: false,
      ditherEnabled: Boolean(ditherState.enabled),
      skipStats: true,
    });

    try {
      const payload = engine.pipeline.buildJobPayload({
        jobId: job.id,
        source: sourceBitmap,
        sourceWidth: frame.width,
        sourceHeight: frame.height,
        ditherState,
        skipStats: true,
        skipCanvasRender: true,
      });
      worker.postMessage(payload, [sourceBitmap]);
    } catch (error) {
      engine.error('Worker', 'Failed to dispatch idle frame job: %o', error);
      engine.workerClient.releaseJob(job.id, { revertFrame: true });
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Export API: read rendered frames without touching the visible frame.      */
  /* ------------------------------------------------------------------------ */

  /**
   * Resolves with the cached render of a GIF frame ({ width, height, pixels }),
   * asking the background renderer to do that frame next if it is not ready.
   * Rejects if the frame disappears, the signal aborts or the timeout expires.
   */
  waitForRenderedFrame(frameIndex, { signal, timeoutMs = 30000 } = {}) {
    return new Promise((resolve, reject) => {
      const frame = useGifStore.getState().frames?.[frameIndex];
      if (!frame) {
        reject(new Error(`Frame ${frameIndex + 1} does not exist.`));
        return;
      }

      let settled = false;
      let unsubscribe = null;
      let timer = null;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        unsubscribe?.();
        if (timer !== null) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (this.priorityFrameIndex === frameIndex) this.priorityFrameIndex = null;
        fn(value);
      };
      const onAbort = () => finish(reject, signal.reason || new DOMException('Export cancelled.', 'AbortError'));

      const check = (state) => {
        const index = state.frames?.[frameIndex] === frame ? frameIndex : state.frames?.indexOf(frame) ?? -1;
        if (index < 0) {
          finish(reject, new Error('The frames changed while exporting.'));
          return;
        }
        // 'done' always comes with cached pixels (see gifStore.markFrameRendered).
        const cached = getRenderedFrame(state, index);
        if (cached) finish(resolve, cached);
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      check(useGifStore.getState());
      if (settled) return;

      unsubscribe = useGifStore.subscribe(check);
      timer = setTimeout(() => {
        finish(reject, new Error(`Frame ${frameIndex + 1} did not finish rendering in time.`));
      }, timeoutMs);

      this.priorityFrameIndex = frameIndex;
      this.scheduleIdleFrameRender();
    });
  }

  markGifFramesPending() {
    this.idleGeneration += 1;
    this.cancelIdleFrameRender();
    const gifState = useGifStore.getState();
    if ((gifState.frames?.length || 0) > 1) {
      gifState.markAllPending();
      this.scheduleIdleFrameRender();
    }
  }
}
