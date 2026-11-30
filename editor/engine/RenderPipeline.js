import usePerformanceStore from '../stores/engine/performanceStore';
import usePaletteStore, { EXTRACT_METHOD } from '../stores/data/paletteStore';
import useDitherStore from '../stores/engine/ditherStore';
import frameRenderCache from '../stores/media/frameRenderCache';
import useGifStore from '../stores/media/gifStore';
import useParamsStore from '../stores/data/paramsStore';
import useSizeStore from '../stores/media/sizeStore';
import useWebcamStore from '../stores/media/webcamStore';
import useImageStore from '../stores/media/imageStore';
import useProcessingStore from '../stores/engine/processingStore';
import useViewStore from '../stores/ui/viewStore';
import { registerPaletteReference, registerRenderSnapshot } from '../utils/canvasRegistry';
import { normalizePalette, hexToRgbUnit, captureThumbnailDataUrl } from '../utils/shaderHelpers';

const PROCESSING_VISIBILITY_DELAY_MS = 100;

/**
 * Foreground render loop: coalesces render requests (queueProcessing), posts
 * the job to the worker (dispatchProcessing) and applies what comes back
 * (handleWorkerMessage). Also owns the delayed "rendering" spinner.
 */
export class RenderPipeline {
  constructor(engine) {
    this.engine = engine;

    this.activeJobs = 0;
    this.rafId = null;
    this.processingVisibilityTimer = null;
    this.processingVisible = false;
    this.processingQueued = false;
    this.pendingPaletteRefresh = false;

    this.noiseFrame = 0;
  }

  /** Forgets queued work and the spinner count; used when a new source is initialized. */
  reset() {
    this.activeJobs = 0;
    this.processingQueued = false;
    this.pendingPaletteRefresh = false;
    this.processingVisible = false;
  }

  dispose() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.processingVisibilityTimer !== null) {
      window.clearTimeout(this.processingVisibilityTimer);
      this.processingVisibilityTimer = null;
    }
    this.activeJobs = 0;
    this.processingVisible = false;
    this.processingQueued = false;
    this.pendingPaletteRefresh = false;
  }

  setProcessingVisible(visible) {
    this.processingVisible = visible;
    useProcessingStore.getState().setRenderProcessing(visible);
  }

  setProcessingDelta(delta) {
    this.activeJobs = Math.max(0, this.activeJobs + delta);

    if (this.activeJobs > 0) {
      if (!this.processingVisible && this.processingVisibilityTimer === null) {
        this.processingVisibilityTimer = window.setTimeout(() => {
          this.processingVisibilityTimer = null;
          if (this.activeJobs > 0) {
            this.setProcessingVisible(true);
          }
        }, PROCESSING_VISIBILITY_DELAY_MS);
      }
      return;
    }

    if (this.processingVisibilityTimer !== null) {
      window.clearTimeout(this.processingVisibilityTimer);
      this.processingVisibilityTimer = null;
    }

    this.setProcessingVisible(false);
  }

  async dispatchProcessing(refreshPalette = false) {
    const engine = this.engine;
    const workerClient = engine.workerClient;
    engine.log('Pipeline', 'dispatchProcessing() called. refreshPalette: %o', refreshPalette);
    try {
      if (engine.engineState !== 'READY' && engine.engineState !== 'STREAMING') {
        engine.warn('Pipeline', 'dispatchProcessing aborted: engineState is %s (needs READY/STREAMING)', engine.engineState);
        this.processingQueued = true;
        return;
      }
      const worker = workerClient.worker;
      if (!worker) {
        engine.warn('Pipeline', 'dispatchProcessing aborted: worker is null!');
        return;
      }
      if (this.activeJobs > 0) {
        return;
      }
      if (!engine.activeSource) {
        engine.warn('Pipeline', 'dispatchProcessing aborted: activeSource is null!');
        return;
      }

      const ditherState = useDitherStore.getState();
      const ditherEnabled = Boolean(ditherState.enabled);
      const gifState = useGifStore.getState();
      const frameIndex = gifState.frames.length > 1 ? gifState.currentFrameIndex : -1;
      const skipStats = !refreshPalette && frameIndex >= 0;

      // Lock activeJobs immediately to prevent re-entry during async extraction
      const job = workerClient.createJob('foreground', { worker, frameIndex, refreshPalette, ditherEnabled, skipStats });
      const requestId = job.id;

      try {
        usePerformanceStore.getState().setPipelineStart();
        this.noiseFrame += 1;
        engine.surface.preserveVisibleOutput();

        let sourceBitmap;
        const extractionStartTime = performance.now();
        try {
          sourceBitmap = await createImageBitmap(engine.activeSource);
          usePerformanceStore.getState().recordExtractionEnd(performance.now() - extractionStartTime);
        } catch (error) {
          engine.error('Pipeline', 'Failed to create ImageBitmap from active source: %o', error);
          workerClient.releaseJob(requestId, { revertFrame: true });
          engine.surface.preserveVisibleOutput();
          this.processingQueued = false;
          return;
        }

        if (engine.disposed || workerClient.worker !== worker || workerClient.jobs.get(requestId) !== job) {
          sourceBitmap?.close?.();
          workerClient.releaseJob(requestId, { revertFrame: true });
          // A newer request may have been queued while we were extracting.
          if (this.processingQueued && !engine.disposed) this.queueProcessing(false);
          return;
        }

        const sourceW = engine.activeSource?.naturalWidth || engine.activeSource?.width || sourceBitmap.width || 1;
        const sourceH = engine.activeSource?.naturalHeight || engine.activeSource?.height || sourceBitmap.height || 1;
        const payload = this.buildJobPayload({
          jobId: requestId,
          source: sourceBitmap,
          sourceWidth: sourceW,
          sourceHeight: sourceH,
          ditherState,
          histogram: true,
          skipStats: frameIndex >= 0 && (gifState.playing || gifState.exporting || frameIndex !== gifState.currentFrameIndex),
        });

        engine.log('Worker', 'Dispatching job %d. customSize: %d x %d, ditherEnabled: %o', requestId, payload.customWidth, payload.customHeight, ditherEnabled);
        usePerformanceStore.getState().setCurrentPhase('dithering');
        job.startTime = performance.now();
        worker.postMessage(payload, [sourceBitmap]);
      } catch (error) {
        engine.error('Worker', 'Failed to dispatch job: %o', error);
        workerClient.releaseJob(requestId, { revertFrame: true });
        usePerformanceStore.getState().setCurrentPhase(null);
        engine.surface.preserveVisibleOutput();
      }
    } catch (err) {
      engine.error('Pipeline', 'CRITICAL ERROR inside dispatchProcessing: %o', err);
    }
  }

  /** Builds the worker message shared by foreground and idle (background frame) jobs. */
  buildJobPayload({ jobId, source, sourceWidth, sourceHeight, ditherState, histogram = false, skipStats = true, skipCanvasRender = false }) {
    const sizeState = useSizeStore.getState();
    const paramsState = useParamsStore.getState();
    const paletteState = usePaletteStore.getState();
    const paletteColors = normalizePalette(paletteState.colors, paletteState.colorCount);
    const crop = sizeState.crop || { top: 0, bottom: 0, left: 0, right: 0 };
    const dither = ditherState || useDitherStore.getState();

    return {
      jobId,
      source,
      customWidth: sizeState.customSize?.customWidth || sourceWidth,
      customHeight: sizeState.customSize?.customHeight || sourceHeight,
      paletteRgb: paletteColors.map((color) => hexToRgbUnit(color.hex)),
      forceCpu: paramsState.forceCpu,
      excludeAlpha: Boolean(paramsState.excludeAlpha),
      watermarkEnabled: this.engine.watermarkEnabled,
      ...(histogram ? { histogramEnabled: paramsState.histogramEnabled ?? true } : {}),
      skipStats,
      ...(skipCanvasRender ? { skipCanvasRender: true } : {}),
      dither: {
        enabled: Boolean(dither.enabled),
        method: dither.method,
        amount: dither.amount,
        seed: dither.seed,
        matrixScale: dither.matrixScale,
      },
      crop: {
        top: crop.top || 0,
        bottom: crop.bottom || 0,
        left: crop.left || 0,
        right: crop.right || 0,
      },
      adjustments: {
        gamma: paramsState.gamma,
        blacks: paramsState.blacks,
        whites: paramsState.whites,
        contrast: paramsState.contrast,
        saturation: paramsState.saturation,
        hue: paramsState.hue,
      },
      noise: {
        enabled: paramsState.noiseEnabled,
        noiseCoverage: paramsState.noiseCoverage,
        noiseIntensity: paramsState.noiseIntensity,
        noiseSaturation: paramsState.noiseSaturation,
        noisePhase: this.noiseFrame % 100,
      },
      blur: {
        enabled: paramsState.blurEnabled,
        blurStrength: paramsState.blurStrength,
        edgeStrength: paramsState.edgeStrength,
        passes: paramsState.passes,
      },
    };
  }

  flushProcessingQueue() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.activeJobs > 0) {
      this.processingQueued = true;
      return;
    }

    const shouldRefreshPalette = this.pendingPaletteRefresh;
    this.pendingPaletteRefresh = false;
    this.processingQueued = false;
    this.dispatchProcessing(shouldRefreshPalette);
  }

  queueProcessing(refreshPalette = false) {
    this.pendingPaletteRefresh = this.pendingPaletteRefresh || refreshPalette;
    this.processingQueued = true;

    if (this.engine.engineState !== 'READY' && this.engine.engineState !== 'STREAMING') {
      return;
    }

    if (this.engine.isWebcamMode) {
      this.flushProcessingQueue();
      return;
    }

    if (this.rafId !== null) {
      return;
    }

    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.flushProcessingQueue();
    });
  }

  handleWorkerMessage(data) {
    const engine = this.engine;
    const workerClient = engine.workerClient;
    const surface = engine.surface;
    const {
      jobId,
      referencePixels,
      outputPixels,
      width: outWidth,
      height: outHeight,
      uniqueColorCount,
      histogram,
      error,
      isImageReady,
      isStatsReady,
    } = data;

    const job = workerClient.jobs.get(jobId);
    if (!job) {
      // Released job (re-init, restart, superseded): its result must not be applied.
      return;
    }
    const isIdleJob = job.kind === 'idle';

    if (error || engine.disposed) {
      if (error) engine.error('Worker', 'Worker reported error on job %d: %o', jobId, error);
      workerClient.releaseJob(jobId, { revertFrame: true });
      usePerformanceStore.getState().setCurrentPhase(null);
      surface.preserveVisibleOutput();
      if (this.processingQueued) this.queueProcessing(false);
      return;
    }

    if (job.refreshPalette && (isImageReady || isStatsReady)) {
      job.refreshPalette = false;
      if (referencePixels && referencePixels.byteLength > 0) {
        registerPaletteReference({
          width: outWidth,
          height: outHeight,
          pixels: new Uint8ClampedArray(referencePixels.slice(0)),
        });
      }
      usePaletteStore.getState().generatePalette().catch((err) => {
        engine.error('Palette', 'palette generation failed: %o', err);
      });
    }

    const gifFrameIndex = workerClient.resolveJobFrameIndex(job);
    const isFrameJob = job.frameIndex >= 0;

    if (isImageReady) {
      workerClient.settleJob(job);
      usePerformanceStore.getState().recordDithering(performance.now() - job.startTime);

      // Background results computed with outdated settings, or for a frame that
      // was deleted meanwhile, are discarded instead of being cached as 'done'.
      const isStale = isFrameJob && (gifFrameIndex < 0 || (isIdleJob && job.generation !== engine.frames.idleGeneration));
      if (isStale) {
        workerClient.releaseJob(jobId, { revertFrame: true });
        if (this.processingQueued) this.queueProcessing(false);
        else engine.frames.scheduleIdleFrameRender();
        return;
      }

      if (data.timings) {
        const { noise, adjustment, blur, dithering } = data.timings;
        usePerformanceStore.setState((state) => ({
          timing: {
            ...state.timing,
            noise: noise || 0,
            adjustment: adjustment || 0,
            blur: blur || 0,
            dithering: dithering || 0,
          }
        }));
      }

      const output = new Uint8ClampedArray(outputPixels);
      let reference = null;
      if (referencePixels && referencePixels.byteLength > 0) {
        reference = new Uint8ClampedArray(referencePixels);
        registerPaletteReference({
          width: outWidth,
          height: outHeight,
          pixels: reference,
        });
      }

      const currentActiveIndex = useGifStore.getState().currentFrameIndex;
      const isCurrentFrame = !isFrameJob || gifFrameIndex === currentActiveIndex;

      // CRITICAL: The main viewport in zoomable div MUST ONLY display the CURRENT active frame!
      if (isCurrentFrame) {
        const textureUpdateStart = performance.now();
        usePerformanceStore.getState().setCurrentPhase('texture');
        surface.updateOutputTexture(output, outWidth, outHeight);
        usePerformanceStore.getState().recordTextureUpdate(performance.now() - textureUpdateStart);

        surface.outputMode = job.ditherEnabled ? 'dither' : 'clean';
        surface.outputReady = true;
      }

      if (isFrameJob) {
        let thumbnailUrl = '';
        const gifState = useGifStore.getState();
        const shouldCaptureThumb = gifState.thumbnailsEnabled !== false && (useViewStore.getState().gifThumbnails !== false);

        if (shouldCaptureThumb) {
          if (isCurrentFrame) {
            thumbnailUrl = captureThumbnailDataUrl(surface.outputCanvas, 60);
          } else {
            // Render thumbnail on an offscreen canvas without ever touching viewport/zoomable div
            const thumbCanvas = document.createElement('canvas');
            thumbCanvas.width = outWidth;
            thumbCanvas.height = outHeight;
            const tCtx = thumbCanvas.getContext('2d');
            if (tCtx) {
              tCtx.putImageData(new ImageData(output, outWidth, outHeight), 0, 0);
              thumbnailUrl = captureThumbnailDataUrl(thumbCanvas, 60);
            }
          }
        }

        const cachedFrame = {
          width: outWidth,
          height: outHeight,
          pixels: new Uint8ClampedArray(output),
          referencePixels: reference ? new Uint8ClampedArray(reference) : null,
          uniqueColors: uniqueColorCount ?? 0,
        };
        useGifStore.getState().markFrameRendered(job.originId || gifFrameIndex, thumbnailUrl || '', cachedFrame);
      }

      if (isCurrentFrame) {
        const syncStart = performance.now();
        usePerformanceStore.getState().setCurrentPhase('sync');
        surface.syncVisibleLayer();
        usePerformanceStore.getState().recordLayerSync(performance.now() - syncStart);

        usePerformanceStore.getState().recordPipelineComplete();
        useImageStore.setState({ lastRenderJobId: jobId });
      }

      if (engine.isWebcamMode) {
        useWebcamStore.getState().recordRenderedFrame();

        if (!engine.paletteFrozenForWebcam) {
          engine.paletteFrozenForWebcam = true;
          const paletteState = usePaletteStore.getState();
          if (paletteState.method !== EXTRACT_METHOD.CUSTOM) {
            paletteState.generatePalette().then(() => {
              usePaletteStore.getState().setMethod(EXTRACT_METHOD.CUSTOM);
              useWebcamStore.getState().setPaletteFrozen(true);
            }).catch((e) => {
              engine.error('Palette', 'Webcam palette generation failed: %o', e);
              useWebcamStore.getState().setPaletteFrozen(true);
            });
          } else {
            useWebcamStore.getState().setPaletteFrozen(true);
          }
        }
      }

      // Keep the record only while its stats are still expected.
      if (isIdleJob || job.skipStats || !isCurrentFrame) {
        workerClient.jobs.delete(jobId);
      }

      if (this.processingQueued) {
        this.queueProcessing(false);
      } else {
        engine.frames.scheduleIdleFrameRender();
      }
    }

    if (isStatsReady) {
      workerClient.jobs.delete(jobId);
      const reference = new Uint8ClampedArray(referencePixels);
      registerPaletteReference({
        width: outWidth,
        height: outHeight,
        pixels: reference,
        histogram: histogram,
      });
      registerRenderSnapshot({
        uniqueColors: uniqueColorCount ?? 0,
        originalUniqueColors: engine.originalUniqueColors,
      });

      if (gifFrameIndex >= 0) {
        // Stats arrive after the pixels: update the cached entry in place
        // (the cache is not reactive, nothing needs to be notified).
        const originKey = job.originId || useGifStore.getState().frames[gifFrameIndex]?.originId;
        const cached = frameRenderCache.get(originKey);
        if (cached) cached.uniqueColors = uniqueColorCount ?? 0;
      }
    }
  }
}
