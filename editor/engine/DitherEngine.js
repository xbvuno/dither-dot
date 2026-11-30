import usePerformanceStore from '../stores/engine/performanceStore';
import usePaletteStore, { EXTRACT_METHOD } from '../stores/data/paletteStore';
import useDitherStore from '../stores/engine/ditherStore';
import frameRenderCache from '../stores/media/frameRenderCache';
import useGifStore, { getFrameStatus, getRenderedFrame } from '../stores/media/gifStore';
import useParamsStore from '../stores/data/paramsStore';
import useSizeStore from '../stores/media/sizeStore';
import useWebcamStore, { WEBCAM_SOURCE } from '../stores/media/webcamStore';
import useImageStore from '../stores/media/imageStore';
import useProcessingStore from '../stores/engine/processingStore';
import useWatermarkStore from '../stores/media/watermarkStore';
import useViewStore from '../stores/ui/viewStore';
import { notify } from '../stores/ui/popupStore';
import { TASK, beginTask, endTask } from '../stores/ui/taskStore';
import { resetToDefault as resetSourceToDefault } from '../services/mediaService';

import {
  registerPaletteReference,
  registerRenderSnapshot,
  registerOutputCanvas,
} from '../utils/canvasRegistry';

import {
  normalizePalette,
  hexToRgbUnit,
  captureThumbnailDataUrl,
  drawWebcamFrameToCanvas,
  getTargetDisplaySize,
  getDrawableDimensions,
  loadTexture,
  countUniqueColorsFromImageSource,
} from '../utils/shaderHelpers';

import { EngineLogger } from './EngineLogger';
import { WatermarkRenderer } from './WatermarkRenderer';

import watermarkImage from "../assets/watermark/watermark.png";
import watermarkMiniImage from "../assets/watermark/watermark-mini.png";
import wallpaperImageInline from "../assets/wallpaper-mini.png?inline";

const DITHER_WORKER_TIMEOUT_MS = 10000;
const PROCESSING_VISIBILITY_DELAY_MS = 100;
const VIEWER_LOADING_VISIBILITY_DELAY_MS = 100;
const WORKER_RESTART_WINDOW_MS = 15000;
const WORKER_MAX_RESTARTS = 3;
const IDLE_JOB_TIMEOUT_MS = 30000;



class DitherEngine {
  constructor() {
    this.canvasHost = null;
    this.viewportCanvas = null;
    this.splitOverlayCanvas = null;
    this.splitOverlayCtx = null;
    this.splitOverlayImage = null;
    
    this.activeSource = null;
    this.originalUniqueColors = 0;
    this.previewingOriginal = false;
    
    this.outputCanvas = null;
    this.outputContext = null;
    this.outputReady = false;
    this.outputMode = 'none';
    
    this.isWebcamMode = false;
    this.paletteFrozenForWebcam = false;
    this.watermarkEnabled = false;
    this.disposed = false;
    
    this.worker = null;
    this.latestRequestId = 0;
    this.activeJobs = 0;
    
    // Single source of truth for every job posted to the dither worker.
    // See createJob / settleJob / releaseJob / releaseAllJobs.
    this.jobs = new Map();
    this.workerRestartTimes = [];

    this.rafId = null;
    this.processingVisibilityTimer = null;
    this.processingVisible = false;
    this.processingQueued = false;
    this.pendingPaletteRefresh = false;
    
    this.noiseFrame = 0;

    this.watermarkRenderer = new WatermarkRenderer();
    
    this.webcamVideo = null;
    this.webcamCanvas = null;
    this.webcamCtx = null;
    this.webcamLoopTimer = null;
    this.webcamMirror = false;
    
    /** Last getRenderSettingsKey(); frames become pending when it changes. */
    this.renderSettingsKey = null;
    this.lifecycleToken = 0;
    this.viewerLoadingTimer = null;
    this.sourceLoadTaskId = null;
    this.lastSizedSourceImg = null;
    this.previousColorParams = null;
    
    this.idleRenderTimer = null;
    this.idleGeneration = 0;
    this.priorityFrameIndex = null;
    this.latestForegroundRequestId = 0;
    this.frameSourceCanvas = null;
    this.frameSourceCtx = null;
    this.activeSourceImg = null;
    this.previousDitherState = null;

    this.engineState = 'IDLE';
    this.subscriptions = [];

    // Initialize logging preference
    const storedDebug = typeof localStorage !== 'undefined' ? localStorage.getItem('dither-dot:debug') : null;
    this.logger = new EngineLogger(storedDebug === 'true');
    this.debugEnabled = this.logger.debugEnabled;

    // Expose engine to Chrome Console
    if (typeof window !== 'undefined') {
      window.ditherEngine = this;
      window.toggleDitherDebug = (enabled) => this.setLogging(enabled);

      const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
      console.log(
        '%c ',
        `background: url(${wallpaperImageInline}) no-repeat; background-size: cover; padding: 64px 50%; background-position: 50% 50%; line-height: 0; font-size: 0; image-rendering: pixelated;`
      );
const action = this.debugEnabled ? "disable" : "enable";

    console.log(
      `%cDITHER-DOT v${appVersion}%c
%c[GITHUB]%c\u00A0https://github.com/xbvuno/dither-dot
%cRun %ctoggleDitherDebug()%c to ${action} detailed rendering logs in the console.`,
      "font-weight: bold; font-size: 1.05em; color: inherit;",
      "color: inherit;",
      "font-weight: bold; color: inherit;",
      "color: inherit;",
      "color: inherit;",
      "color: #ca8a04; font-weight: bold; font-family: monospace;",
      "color: inherit;"
    );
    }
  }

  log(category, message, ...args) {
    this.logger.log(category, message, ...args);
  }

  warn(category, message, ...args) {
    this.logger.warn(category, message, ...args);
  }

  error(category, message, ...args) {
    this.logger.error(category, message, ...args);
  }

  setLogging(enabled) {
    this.debugEnabled = this.logger.setLogging(enabled);
    if (this.worker) {
      this.worker.postMessage({ type: 'setLogging', enabled: this.debugEnabled });
    }
  }

  setEngineState(nextState) {
    const prevState = this.engineState;
    if (prevState !== nextState) {
      this.engineState = nextState;
      this.log('FSM', 'State transitioned: %s -> %s', prevState, nextState);
      if ((nextState === 'READY' || nextState === 'STREAMING') && this.processingQueued) {
        this.queueProcessing(false);
      }
    }
  }

  /** Cancels the delayed "loading source" spinner and closes its task. */
  clearViewerLoadingTimer() {
    if (this.viewerLoadingTimer !== null) {
      window.clearTimeout(this.viewerLoadingTimer);
      this.viewerLoadingTimer = null;
    }
    endTask(this.sourceLoadTaskId);
    this.sourceLoadTaskId = null;
  }

  // ---------------------------------------------------------------------------
  // Job bookkeeping
  //
  // Every message posted to the dither worker gets exactly one record here.
  // Foreground jobs hold one unit of `activeJobs` (the render spinner) until
  // they are settled; the unit is released exactly once, whatever path the job
  // takes (result, worker error, timeout, worker restart, re-init).
  // ---------------------------------------------------------------------------

  createJob(kind, { worker, frameIndex = -1, refreshPalette = false, ditherEnabled = false, skipStats = false } = {}) {
    const id = ++this.latestRequestId;
    const gifState = useGifStore.getState();
    const originId = frameIndex >= 0 ? (gifState.frames?.[frameIndex]?.originId ?? null) : null;
    const job = {
      id,
      kind,
      worker,
      frameIndex,
      originId,
      generation: this.idleGeneration,
      refreshPalette,
      ditherEnabled,
      skipStats,
      startTime: performance.now(),
      timeoutId: null,
      counted: false,
      settled: false,
    };

    if (kind === 'foreground') {
      // Drop settled jobs that are only waiting for stats: the worker discards
      // stats of a job as soon as a newer one arrives, so they would never come.
      for (const [jobId, other] of this.jobs) {
        if (other.settled) this.jobs.delete(jobId);
      }
      this.latestForegroundRequestId = id;
      job.counted = true;
      this.setProcessingDelta(1);
      job.timeoutId = window.setTimeout(() => {
        if (this.disposed || this.jobs.get(id) !== job || job.settled) return;
        if (this.worker !== job.worker) {
          this.releaseJob(id, { revertFrame: true });
          return;
        }
        this.error('Worker', 'dither worker timeout on job %d after %dms', id, DITHER_WORKER_TIMEOUT_MS);
        this.recoverFromWorkerFailure('timeout', new Error('Timed out waiting dither worker response'));
      }, DITHER_WORKER_TIMEOUT_MS);
    } else {
      // Background jobs never restart the worker; if their answer never comes,
      // just give the frame back to the idle scheduler.
      job.timeoutId = window.setTimeout(() => {
        if (this.jobs.get(id) !== job) return;
        this.warn('Worker', 'idle job %d got no answer, returning frame to pending', id);
        this.releaseJob(id, { revertFrame: true });
        this.scheduleIdleFrameRender();
      }, IDLE_JOB_TIMEOUT_MS);
    }

    this.jobs.set(id, job);
    if (originId) {
      gifState.markFrameRendering(originId);
    }
    return job;
  }

  /** Releases the spinner unit and timeout of a job but keeps the record (stats may follow). */
  settleJob(job) {
    if (!job || job.settled) return;
    job.settled = true;
    if (job.timeoutId !== null) {
      window.clearTimeout(job.timeoutId);
      job.timeoutId = null;
    }
    if (job.counted) {
      job.counted = false;
      this.setProcessingDelta(-1);
    }
  }

  /** Settles and forgets a job. With revertFrame, a frame left in 'rendering' goes back to 'pending'. */
  releaseJob(jobId, { revertFrame = false } = {}) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    this.settleJob(job);
    this.jobs.delete(jobId);
    if (revertFrame && job.originId) {
      useGifStore.getState().markFramePendingIfRendering?.(job.originId);
    }
    return job;
  }

  releaseAllJobs({ revertFrames = true } = {}) {
    for (const jobId of Array.from(this.jobs.keys())) {
      this.releaseJob(jobId, { revertFrame: revertFrames });
    }
  }

  /** Resolves the current timeline index of the frame a job was rendering, or -1 if it is gone. */
  resolveJobFrameIndex(job) {
    if (!job || job.frameIndex < 0) return -1;
    const frames = useGifStore.getState().frames || [];
    if (job.originId) {
      if (frames[job.frameIndex]?.originId === job.originId) return job.frameIndex;
      return frames.findIndex((frame) => frame.originId === job.originId);
    }
    return job.frameIndex < frames.length ? job.frameIndex : -1;
  }

  detach(canvasHost) {
    if (this.canvasHost === canvasHost) {
      this.canvasHost = null;
    }
  }

  clearSubscriptions() {
    this.subscriptions.forEach((unsub) => {
      try {
        if (typeof unsub === 'function') unsub();
      } catch {
        // ignore
      }
    });
    this.subscriptions = [];
  }

  async init(canvasHost, sourceImg) {
    this.log('Pipeline', 'init() entered. sourceImg type/details: %s', typeof sourceImg === 'string' ? sourceImg.slice(0, 50) + "..." : typeof sourceImg);

    // If the engine is already initialized with this exact source, just re-attach the canvas host without re-running pipeline or resetting frames!
    if (this.worker && this.activeSourceImg === sourceImg && !this.disposed && (this.engineState === 'READY' || this.engineState === 'STREAMING')) {
      this.canvasHost = canvasHost;
      this.recreateViewportCanvas();

      if (!this.subscriptions || this.subscriptions.length === 0) {
        this.setupSubscriptions();
      }

      const gifState = useGifStore.getState();
      if ((gifState.frames?.length || 0) > 1) {
        this.swapSourceFrame(gifState.currentFrameIndex);
      } else if (this.outputCanvas && this.outputContext && this.outputReady) {
        // Redraw cached output directly onto the new viewport canvas
        const imgData = this.outputContext.getImageData(0, 0, this.outputCanvas.width, this.outputCanvas.height);
        const copy = new Uint8ClampedArray(imgData.data);
        this.worker.postMessage({
          type: 'drawFrame',
          pixels: copy.buffer,
          width: this.outputCanvas.width,
          height: this.outputCanvas.height,
          watermarkEnabled: this.watermarkEnabled,
        }, [copy.buffer]);
        this.syncVisibleLayer();
      } else {
        this.syncVisibleLayer();
        this.queueProcessing(true);
      }

      this.clearViewerLoadingTimer();
      useImageStore.getState().setEngineReady(true);
      return;
    }

    this.canvasHost = canvasHost;
    this.disposed = false;
    // The old worker is about to be terminated: forget its jobs (and their
    // timeouts) so nothing from the previous source can touch the new worker.
    this.releaseAllJobs({ revertFrames: true });
    this.cancelIdleFrameRender();
    this.activeJobs = 0;
    this.processingQueued = false;
    this.pendingPaletteRefresh = false;
    this.processingVisible = false;
    const lifecycleToken = ++this.lifecycleToken;
    
    this.clearViewerLoadingTimer();
    // Only show the source spinner if loading takes noticeably long.
    this.viewerLoadingTimer = window.setTimeout(() => {
      this.viewerLoadingTimer = null;
      if (this.lifecycleToken !== lifecycleToken || this.disposed) return;
      this.sourceLoadTaskId = beginTask(TASK.SOURCE_LOAD, 'Loading source');
    }, VIEWER_LOADING_VISIBILITY_DELAY_MS);

    // Clean up previous worker and subscriptions if re-initializing with new source
    this.clearSubscriptions();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }

    // Initialize worker
    this.worker = new Worker(new URL('../workers/ditherWorker.js', import.meta.url), { type: 'module' });
    this.bindWorkerHandlers(this.worker);
    this.worker.postMessage({ type: 'setLogging', enabled: this.debugEnabled });

    try {
      this.setEngineState('LOADING');
      this.isWebcamMode = sourceImg === WEBCAM_SOURCE;
      // Forget the previous source right away so the fast path above can never
      // match a half-loaded (or webcam-replaced) source.
      this.activeSourceImg = this.isWebcamMode ? WEBCAM_SOURCE : null;
      this.paletteFrozenForWebcam = false;
      this.watermarkEnabled = Boolean(useWatermarkStore.getState().enabled);
      
      this.previewingOriginal = Boolean(useViewStore.getState().previewingOriginal);

      let texture;
      if (this.isWebcamMode) {
        texture = await this.initWebcam(lifecycleToken);
        if (!texture) return;
      } else {
        texture = await loadTexture(sourceImg);
        if (this.lifecycleToken !== lifecycleToken || this.disposed) return;
        if (!texture) {
          throw new Error('Unable to create texture from source image');
        }
        this.activeSource = texture;
        this.activeSourceImg = sourceImg;
        let originalUniqueColors = 0;
        try {
          originalUniqueColors = await countUniqueColorsFromImageSource(sourceImg);
        } catch (error) {
          this.error('Pipeline', 'Failed to calculate unique colors: %o', error);
        }
        if (this.lifecycleToken !== lifecycleToken || this.disposed) return;
        this.originalUniqueColors = originalUniqueColors;
      }

      const width = texture.naturalWidth || texture.width || 0;
      const height = texture.naturalHeight || texture.height || 0;
      if (!width || !height) {
        throw new Error('Source image has invalid size');
      }

      const [watermarkTexture, watermarkMiniTexture] = await Promise.all([
        loadTexture(watermarkImage),
        loadTexture(watermarkMiniImage),
      ]);
      if (this.lifecycleToken !== lifecycleToken || this.disposed) return;
      if (!watermarkTexture || !watermarkMiniTexture) {
        throw new Error('Unable to create texture from watermark image');
      }

      // Custom size and crop belong to the source: keep them when the same
      // source is re-initialized (remount, split view, recovery).
      const isNewSource = this.lastSizedSourceImg !== sourceImg;
      useSizeStore.getState().setSize({ width, height }, { resetCustom: isNewSource });
      this.lastSizedSourceImg = sourceImg;
      this.recreateViewportCanvas();

      if (!this.isWebcamMode) {
        const overlayImg = new Image();
        overlayImg.crossOrigin = 'anonymous';
        overlayImg.onload = () => {
          if (this.lifecycleToken !== lifecycleToken || this.disposed) return;
          this.syncSplitOverlay();
        };
        overlayImg.src = sourceImg;
        this.splitOverlayImage = overlayImg;
      } else {
        this.splitOverlayImage = texture;
      }

      this.watermarkRenderer.normalImg = watermarkTexture;
      this.watermarkRenderer.miniImg = watermarkMiniTexture;
      this.syncWatermarkPalette();

      const initialDisplaySize = getTargetDisplaySize();
      this.applyDisplaySize(initialDisplaySize.width, initialDisplaySize.height);

      const initParams = useParamsStore.getState();
      this.previousColorParams = {
        noiseCoverage: initParams.noiseCoverage,
        noiseIntensity: initParams.noiseIntensity,
        noiseSaturation: initParams.noiseSaturation,
        gamma: initParams.gamma,
        blacks: initParams.blacks,
        whites: initParams.whites,
        contrast: initParams.contrast,
        saturation: initParams.saturation,
        hue: initParams.hue,
      };

      this.syncVisibleLayer();
      
      // Setup store subscriptions
      this.setupSubscriptions();

      const currentGifState = useGifStore.getState();
      if ((currentGifState.frames?.length || 0) > 1) {
        this.previousGifState = {
          frames: currentGifState.frames,
          currentFrameIndex: currentGifState.currentFrameIndex,
        };
        this.swapSourceFrame(currentGifState.currentFrameIndex);
      }

      // Only now is the engine fully wired for this source. Marking READY any
      // earlier lets a concurrent init() take the fast path half-way through.
      if (!this.isWebcamMode) {
        this.setEngineState('READY');
      }

      // Trigger initial processing
      this.queueProcessing(true);
      
      this.clearViewerLoadingTimer();
      useImageStore.getState().setEngineReady(true);
    } catch (error) {
      if (this.lifecycleToken === lifecycleToken && !this.disposed) {
        useProcessingStore.getState().setRenderProcessing(false);
        this.clearViewerLoadingTimer();
        useImageStore.getState().setEngineReady(true);
        this.setEngineState('ERROR');
        this.error('Pipeline', 'Error during initialization: %o', error);
        notify('Unable to load the selected image. Please try another file.', 'error');
      }
    } finally {
      // Early returns (webcam failure, ...) must not leave the source spinner open.
      if (this.lifecycleToken === lifecycleToken) {
        this.clearViewerLoadingTimer();
      }
    }
  }

  /**
   * Everything that changes the rendered pixels, derived from the payload the
   * worker receives: a setting cannot affect the output without also
   * changing this key, so frames are never left stale by a forgotten check.
   */
  getRenderSettingsKey() {
    const payload = this.buildJobPayload({ jobId: 0, source: null, sourceWidth: 0, sourceHeight: 0 });
    delete payload.jobId;
    delete payload.source;
    delete payload.skipStats;
    delete payload.forceCpu; // same output on CPU and GPU
    payload.noise = { ...payload.noise, noisePhase: 0 };
    // Read the store, not this.watermarkEnabled: its own subscription may run after this one.
    payload.watermarkEnabled = Boolean(useWatermarkStore.getState().enabled);
    return JSON.stringify(payload);
  }

  setupSubscriptions() {
    // Single invalidation point for animation frames: subscribed first, so it
    // runs before the per-store listeners below queue their render.
    this.renderSettingsKey = this.getRenderSettingsKey();
    const onRenderSettingsChange = () => {
      const key = this.getRenderSettingsKey();
      if (key === this.renderSettingsKey) return;
      this.renderSettingsKey = key;
      this.markGifFramesPending();
      this.queueProcessing(false);
    };
    [useParamsStore, usePaletteStore, useDitherStore, useSizeStore, useWatermarkStore].forEach((store) => {
      this.subscriptions.push(store.subscribe(onRenderSettingsChange));
    });

    this.subscriptions.push(
      useViewStore.subscribe((state) => {
        const showingOriginal = Boolean(state.previewingOriginal);
        this.previewingOriginal = showingOriginal;
        this.syncVisibleLayer();
        if (!showingOriginal && this.processingQueued) {
          this.queueProcessing(false);
        }
      })
    );

    this.subscriptions.push(
      useParamsStore.subscribe((state) => {
        const prevParams = this.previousColorParams || {};
        const nextParams = {
          noiseEnabled: state.noiseEnabled,
          blurEnabled: state.blurEnabled,
          noiseCoverage: state.noiseCoverage,
          noiseIntensity: state.noiseIntensity,
          noiseSaturation: state.noiseSaturation,
          gamma: state.gamma,
          blacks: state.blacks,
          whites: state.whites,
          contrast: state.contrast,
          saturation: state.saturation,
          hue: state.hue,
          excludeAlpha: state.excludeAlpha,
          histogramEnabled: state.histogramEnabled ?? true,
        };

        const colorParamsChanged = !this.previousColorParams || (
          prevParams.noiseEnabled !== nextParams.noiseEnabled ||
          prevParams.blurEnabled !== nextParams.blurEnabled ||
          prevParams.noiseCoverage !== nextParams.noiseCoverage ||
          prevParams.noiseIntensity !== nextParams.noiseIntensity ||
          prevParams.noiseSaturation !== nextParams.noiseSaturation ||
          prevParams.gamma !== nextParams.gamma ||
          prevParams.blacks !== nextParams.blacks ||
          prevParams.whites !== nextParams.whites ||
          prevParams.contrast !== nextParams.contrast ||
          prevParams.saturation !== nextParams.saturation ||
          prevParams.hue !== nextParams.hue ||
          prevParams.excludeAlpha !== nextParams.excludeAlpha
        );

        const histogramToggledOn = Boolean(
          this.previousColorParams &&
          !prevParams.histogramEnabled &&
          nextParams.histogramEnabled
        );

        this.previousColorParams = nextParams;

        if (colorParamsChanged) {
          usePaletteStore.getState().clearPaletteCache?.();
          this.queueProcessing(true);
        } else if (histogramToggledOn) {
          this.queueProcessing(true);
        }
      })
    );

    this.subscriptions.push(
      usePaletteStore.subscribe((state) => {
        const prevState = this.previousPaletteState;
        const methodChanged = !prevState || state.method !== prevState.method;
        const colorCountChanged = !prevState || state.colorCount !== prevState.colorCount;
        const samplingAccuracyChanged = !prevState || state.samplingAccuracy !== prevState.samplingAccuracy;
        const sampleFrameModeChanged = !prevState || state.sampleFrameMode !== prevState.sampleFrameMode;
        const colorsChanged = !prevState || state.colors !== prevState.colors;

        this.previousPaletteState = {
          method: state.method,
          colorCount: state.colorCount,
          samplingAccuracy: state.samplingAccuracy,
          sampleFrameMode: state.sampleFrameMode,
          colors: state.colors,
        };

        // The palette store also holds UI flags (isGeneratingPalette,
        // lastAppliedPalette, user library...). Those must not trigger renders.
        if (!(methodChanged || colorCountChanged || samplingAccuracyChanged || sampleFrameModeChanged || colorsChanged)) {
          return;
        }

        this.syncWatermarkPalette();
        this.syncVisibleLayer();

        const shouldRefreshPalette =
          state.method !== EXTRACT_METHOD.CUSTOM && (methodChanged || colorCountChanged || samplingAccuracyChanged || sampleFrameModeChanged);
        this.queueProcessing(shouldRefreshPalette);
      })
    );

    this.subscriptions.push(
      useDitherStore.subscribe((state) => {
        const prevState = this.previousDitherState;
        const ditherChanged = !prevState || (
          prevState.enabled !== state.enabled ||
          prevState.method !== state.method ||
          prevState.amount !== state.amount ||
          prevState.matrixScale !== state.matrixScale ||
          prevState.seed !== state.seed
        );
        this.previousDitherState = {
          enabled: state.enabled,
          method: state.method,
          amount: state.amount,
          matrixScale: state.matrixScale,
          seed: state.seed,
        };
        if (!ditherChanged) return;

        this.preserveVisibleOutput();
        this.queueProcessing(false);
      })
    );

    this.subscriptions.push(
      useSizeStore.subscribe((state) => {
        const source = this.activeSource;
        if (!source) return;

        const prevState = this.previousSizeState || {};

        const sourceW = source.naturalWidth || source.width || 1;
        const sourceH = source.naturalHeight || source.height || 1;

        const w = Math.max(
          1,
          Math.floor(Number(state.customSize?.customWidth) || Number(state.size?.width) || sourceW || 1),
        );
        const h = Math.max(
          1,
          Math.floor(Number(state.customSize?.customHeight) || Number(state.size?.height) || sourceH || 1),
        );

        if (this.isWebcamMode) {
          useWebcamStore.getState().applyResolutionConstraints(w, h);
        }

        const prevW = Math.max(
          1,
          Math.floor(
            Number(prevState.customSize?.customWidth) ||
            Number(prevState.size?.width) ||
            sourceW ||
            1,
          ),
        );
        const prevH = Math.max(
          1,
          Math.floor(
            Number(prevState.customSize?.customHeight) ||
            Number(prevState.size?.height) ||
            sourceH ||
            1,
          ),
        );

        const left = state.crop?.left || 0;
        const right = state.crop?.right || 0;
        const top = state.crop?.top || 0;
        const bottom = state.crop?.bottom || 0;

        const prevLeft = prevState.crop?.left || 0;
        const prevRight = prevState.crop?.right || 0;
        const prevTop = prevState.crop?.top || 0;
        const prevBottom = prevState.crop?.bottom || 0;

        this.previousSizeState = {
          size: state.size ? { ...state.size } : null,
          customSize: state.customSize ? { ...state.customSize } : null,
          crop: state.crop ? { ...state.crop } : null,
        };

        if (w === prevW && h === prevH && left === prevLeft && right === prevRight && top === prevTop && bottom === prevBottom) {
          return;
        }

        this.applyDisplaySize(w, h);
        this.syncSplitOverlay();

        this.queueProcessing(true);
      })
    );

    this.subscriptions.push(
      useWatermarkStore.subscribe((state) => {
        const nextEnabled = Boolean(state.enabled);
        if (this.watermarkEnabled === nextEnabled) return;
        this.watermarkEnabled = nextEnabled;
        this.syncWatermarkPalette();
        this.queueProcessing(false);
      })
    );

    this.subscriptions.push(
      useWebcamStore.subscribe((state) => {
        const prevState = this.previousWebcamState || {};
        const streamChanged = state.stream !== prevState.stream && state.active && Boolean(state.stream);
        const mirroredChanged = state.mirrored !== prevState.mirrored;
        const becameInactive = prevState.active && !state.active;

        this.previousWebcamState = { mirrored: state.mirrored, active: state.active, stream: state.stream };

        if (streamChanged && this.isWebcamMode && this.webcamVideo && state.stream) {
          this.webcamVideo.srcObject = state.stream;
          this.webcamVideo.play().catch(() => {});
        }

        if (mirroredChanged) {
          this.webcamMirror = Boolean(state.mirrored);
          const video = this.webcamVideo;
          const canvas = this.webcamCanvas;
          const ctx = this.webcamCtx;

          if (video && canvas && ctx && video.readyState >= 2) {
            drawWebcamFrameToCanvas(video, canvas, ctx, this.webcamMirror);
          }

          if (this.isWebcamMode) {
            this.queueProcessing(false);
          }
        }

        if (becameInactive && this.isWebcamMode) {
          this.cleanupWebcam();
          // Only fall back to the default image when nothing else was picked:
          // stopping the webcam is usually a side effect of choosing a new source.
          Promise.resolve().then(() => {
            if (useImageStore.getState().sourceImg === WEBCAM_SOURCE) {
              resetSourceToDefault();
            }
          });
        }
      })
    );

    this.subscriptions.push(
      useGifStore.subscribe((state) => {
        const prevState = this.previousGifState || {};
        const hadFrames = (prevState.frames?.length || 0) > 1;
        const hasFrames = (state?.frames?.length || 0) > 1;
        const framesChanged = state.frames !== prevState.frames;
        const selectionChanged = state.selectedFrameIndices !== prevState.selectedFrameIndices;

        this.previousGifState = {
          frames: state.frames,
          currentFrameIndex: state.currentFrameIndex,
          selectedFrameIndices: state.selectedFrameIndices,
        };

        if (!hasFrames && !hadFrames) return;

        if (framesChanged || (!hadFrames && hasFrames) || state.currentFrameIndex !== prevState.currentFrameIndex) {
          this.swapSourceFrame(state.currentFrameIndex);
        }

        // If in SELECTED sample mode and selection changed, regenerate palette with debounce
        if (selectionChanged && usePaletteStore.getState().sampleFrameMode === 'selected' && usePaletteStore.getState().method !== EXTRACT_METHOD.CUSTOM) {
          if (this.selectionPaletteDebounceTimer) {
            clearTimeout(this.selectionPaletteDebounceTimer);
          }
          this.selectionPaletteDebounceTimer = setTimeout(() => {
            usePaletteStore.getState().generatePalette().catch((err) => {
              this.error('Palette', 'Selection change palette generation failed: %o', err);
            });
          }, 150);
        }
      })
    );

    // Register window layout listener
    let isLayoutChanging = false;
    const handleLayoutChange = () => {
      if (isLayoutChanging) return;
      if (!this.previewingOriginal) return;
      isLayoutChanging = true;
      try {
        this.syncVisibleLayer();
        this.syncSplitOverlay();
      } finally {
        isLayoutChanging = false;
      }
    };
    window.addEventListener('split-compare-layout-changed', handleLayoutChange);
    this.subscriptions.push(() => {
      window.removeEventListener('split-compare-layout-changed', handleLayoutChange);
    });
  }

  destroy() {
    this.setEngineState('IDLE');
    this.disposed = true;

    if (this.selectionPaletteDebounceTimer) {
      clearTimeout(this.selectionPaletteDebounceTimer);
      this.selectionPaletteDebounceTimer = null;
    }
    
    // Unsubscribe from all stores and event listeners
    for (const unsubscribe of this.subscriptions) {
      unsubscribe();
    }
    this.subscriptions = [];

    // Terminate worker
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch (e) {
        this.error('Pipeline', 'Error terminating worker: %o', e);
      }
      this.worker = null;
    }

    this.releaseAllJobs({ revertFrames: true });
    this.cancelIdleFrameRender();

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

    // Clean up webcam
    this.cleanupWebcam();

    // Clean up canvas registry
    registerPaletteReference(null);
    registerOutputCanvas(null);
    registerRenderSnapshot({ uniqueColors: 0, originalUniqueColors: 0 });

    this.clearViewerLoadingTimer();
    useProcessingStore.getState().setRenderProcessing(false);

    // Reset references
    this.canvasHost = null;
    this.viewportCanvas = null;
    this.splitOverlayCanvas = null;
    this.splitOverlayCtx = null;
    this.splitOverlayImage = null;
    this.activeSource = null;
    this.outputCanvas = null;
    this.outputContext = null;
    this.outputReady = false;
    this.outputMode = 'none';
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
    this.log('Pipeline', 'dispatchProcessing() called. refreshPalette: %o', refreshPalette);
    try {
      if (this.engineState !== 'READY' && this.engineState !== 'STREAMING') {
        this.warn('Pipeline', 'dispatchProcessing aborted: engineState is %s (needs READY/STREAMING)', this.engineState);
        this.processingQueued = true;
        return;
      }
      const worker = this.worker;
      if (!worker) {
        this.warn('Pipeline', 'dispatchProcessing aborted: worker is null!');
        return;
      }
      if (this.activeJobs > 0) {
        return;
      }
      if (!this.activeSource) {
        this.warn('Pipeline', 'dispatchProcessing aborted: activeSource is null!');
        return;
      }

      const ditherState = useDitherStore.getState();
      const ditherEnabled = Boolean(ditherState.enabled);
      const gifState = useGifStore.getState();
      const frameIndex = gifState.frames.length > 1 ? gifState.currentFrameIndex : -1;
      const skipStats = !refreshPalette && frameIndex >= 0;

      // Lock activeJobs immediately to prevent re-entry during async extraction
      const job = this.createJob('foreground', { worker, frameIndex, refreshPalette, ditherEnabled, skipStats });
      const requestId = job.id;

      try {
        usePerformanceStore.getState().setPipelineStart();
        this.noiseFrame += 1;
        this.preserveVisibleOutput();

        let sourceBitmap;
        const extractionStartTime = performance.now();
        try {
          sourceBitmap = await createImageBitmap(this.activeSource);
          usePerformanceStore.getState().recordExtractionEnd(performance.now() - extractionStartTime);
        } catch (error) {
          this.error('Pipeline', 'Failed to create ImageBitmap from active source: %o', error);
          this.releaseJob(requestId, { revertFrame: true });
          this.preserveVisibleOutput();
          this.processingQueued = false;
          return;
        }

        if (this.disposed || this.worker !== worker || this.jobs.get(requestId) !== job) {
          sourceBitmap?.close?.();
          this.releaseJob(requestId, { revertFrame: true });
          // A newer request may have been queued while we were extracting.
          if (this.processingQueued && !this.disposed) this.queueProcessing(false);
          return;
        }

        const sourceW = this.activeSource?.naturalWidth || this.activeSource?.width || sourceBitmap.width || 1;
        const sourceH = this.activeSource?.naturalHeight || this.activeSource?.height || sourceBitmap.height || 1;
        const payload = this.buildJobPayload({
          jobId: requestId,
          source: sourceBitmap,
          sourceWidth: sourceW,
          sourceHeight: sourceH,
          ditherState,
          histogram: true,
          skipStats: frameIndex >= 0 && (gifState.playing || gifState.exporting || frameIndex !== gifState.currentFrameIndex),
        });

        this.log('Worker', 'Dispatching job %d. customSize: %d x %d, ditherEnabled: %o', requestId, payload.customWidth, payload.customHeight, ditherEnabled);
        usePerformanceStore.getState().setCurrentPhase('dithering');
        job.startTime = performance.now();
        worker.postMessage(payload, [sourceBitmap]);
      } catch (error) {
        this.error('Worker', 'Failed to dispatch job: %o', error);
        this.releaseJob(requestId, { revertFrame: true });
        usePerformanceStore.getState().setCurrentPhase(null);
        this.preserveVisibleOutput();
      }
    } catch (err) {
      this.error('Pipeline', 'CRITICAL ERROR inside dispatchProcessing: %o', err);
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
      watermarkEnabled: this.watermarkEnabled,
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

    if (this.engineState !== 'READY' && this.engineState !== 'STREAMING') {
      return;
    }

    if (this.isWebcamMode) {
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

  /**
   * The worker crashed, timed out or sent an undecodable message. Every job in
   * flight on it is lost, so release them all, then restart the worker with a
   * small circuit breaker so a worker that cannot even load does not spin.
   */
  recoverFromWorkerFailure(reason, error = null) {
    const errorMessage = error?.message || String(error || reason || 'Unknown worker failure');
    this.error('Worker', 'dither worker failed (%s): %s', reason, errorMessage);

    this.releaseAllJobs({ revertFrames: true });
    this.cancelIdleFrameRender();
    usePerformanceStore.getState().setCurrentPhase(null);
    usePerformanceStore.getState().recordPipelineComplete();

    try {
      this.worker?.terminate();
    } catch {
      // Worker may already be terminated
    }
    this.worker = null;

    if (this.disposed) return;

    const now = performance.now();
    this.workerRestartTimes = this.workerRestartTimes.filter((t) => now - t < WORKER_RESTART_WINDOW_MS);
    this.workerRestartTimes.push(now);
    if (this.workerRestartTimes.length > WORKER_MAX_RESTARTS) {
      this.setEngineState('ERROR');
      this.preserveVisibleOutput();
      notify('The rendering engine keeps failing. Try a smaller output size or reload the page.', 'error');
      return;
    }

    this.worker = new Worker(new URL('../workers/ditherWorker.js', import.meta.url), { type: 'module' });
    this.bindWorkerHandlers(this.worker);
    this.worker.postMessage({ type: 'setLogging', enabled: this.debugEnabled });

    // Recreate viewport canvas because old one's control was permanently transferred to crashed worker
    this.recreateViewportCanvas();
    this.preserveVisibleOutput();
    this.queueProcessing(true);

    this.warn('Worker', 'restarted dither worker after %s', reason);
  }

  bindWorkerHandlers(targetWorker) {
    targetWorker.onmessage = (event) => {
      if (targetWorker !== this.worker) {
        this.warn('Worker', 'Worker message received from an inactive worker. Ignored.');
        return;
      }
      const jobId = event.data?.jobId;
      try {
        this.handleWorkerMessage(event.data);
      } catch (err) {
        // Never let one bad message leave the spinner on: release the job and move on.
        this.error('Worker', 'Failed to handle worker message for job %d: %o', jobId, err);
        this.releaseJob(jobId, { revertFrame: true });
        usePerformanceStore.getState().setCurrentPhase(null);
        this.preserveVisibleOutput();
        if (this.processingQueued) this.queueProcessing(false);
      }
    };

    targetWorker.onerror = (event) => {
      if (targetWorker !== this.worker) return;
      event?.preventDefault?.();
      this.recoverFromWorkerFailure('error', event?.error || new Error(event?.message || 'Worker runtime error'));
    };

    targetWorker.onmessageerror = (event) => {
      if (targetWorker !== this.worker) return;
      this.recoverFromWorkerFailure('messageerror', event?.data || new Error('Worker message deserialization failed'));
    };
  }

  handleWorkerMessage(data) {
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

    const job = this.jobs.get(jobId);
    if (!job) {
      // Released job (re-init, restart, superseded): its result must not be applied.
      return;
    }
    const isIdleJob = job.kind === 'idle';

    if (error || this.disposed) {
      if (error) this.error('Worker', 'Worker reported error on job %d: %o', jobId, error);
      this.releaseJob(jobId, { revertFrame: true });
      usePerformanceStore.getState().setCurrentPhase(null);
      this.preserveVisibleOutput();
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
        this.error('Palette', 'palette generation failed: %o', err);
      });
    }

    const gifFrameIndex = this.resolveJobFrameIndex(job);
    const isFrameJob = job.frameIndex >= 0;

    if (isImageReady) {
      this.settleJob(job);
      usePerformanceStore.getState().recordDithering(performance.now() - job.startTime);

      // Background results computed with outdated settings, or for a frame that
      // was deleted meanwhile, are discarded instead of being cached as 'done'.
      const isStale = isFrameJob && (gifFrameIndex < 0 || (isIdleJob && job.generation !== this.idleGeneration));
      if (isStale) {
        this.releaseJob(jobId, { revertFrame: true });
        if (this.processingQueued) this.queueProcessing(false);
        else this.scheduleIdleFrameRender();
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
        this.updateOutputTexture(output, outWidth, outHeight);
        usePerformanceStore.getState().recordTextureUpdate(performance.now() - textureUpdateStart);

        this.outputMode = job.ditherEnabled ? 'dither' : 'clean';
        this.outputReady = true;
      }

      if (isFrameJob) {
        let thumbnailUrl = '';
        const gifState = useGifStore.getState();
        const shouldCaptureThumb = gifState.thumbnailsEnabled !== false && (useViewStore.getState().gifThumbnails !== false);

        if (shouldCaptureThumb) {
          if (isCurrentFrame) {
            thumbnailUrl = captureThumbnailDataUrl(this.outputCanvas, 60);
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
        this.syncVisibleLayer();
        usePerformanceStore.getState().recordLayerSync(performance.now() - syncStart);

        usePerformanceStore.getState().recordPipelineComplete();
        useImageStore.setState({ lastRenderJobId: jobId });
      }

      if (this.isWebcamMode) {
        useWebcamStore.getState().recordRenderedFrame();

        if (!this.paletteFrozenForWebcam) {
          this.paletteFrozenForWebcam = true;
          const paletteState = usePaletteStore.getState();
          if (paletteState.method !== EXTRACT_METHOD.CUSTOM) {
            paletteState.generatePalette().then(() => {
              usePaletteStore.getState().setMethod(EXTRACT_METHOD.CUSTOM);
              useWebcamStore.getState().setPaletteFrozen(true);
            }).catch((e) => {
              this.error('Palette', 'Webcam palette generation failed: %o', e);
              useWebcamStore.getState().setPaletteFrozen(true);
            });
          } else {
            useWebcamStore.getState().setPaletteFrozen(true);
          }
        }
      }

      // Keep the record only while its stats are still expected.
      if (isIdleJob || job.skipStats || !isCurrentFrame) {
        this.jobs.delete(jobId);
      }

      if (this.processingQueued) {
        this.queueProcessing(false);
      } else {
        this.scheduleIdleFrameRender();
      }
    }

    if (isStatsReady) {
      this.jobs.delete(jobId);
      const reference = new Uint8ClampedArray(referencePixels);
      registerPaletteReference({
        width: outWidth,
        height: outHeight,
        pixels: reference,
        histogram: histogram,
      });
      registerRenderSnapshot({
        uniqueColors: uniqueColorCount ?? 0,
        originalUniqueColors: this.originalUniqueColors,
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


  recreateViewportCanvas() {
    this.log('Canvas', 'recreateViewportCanvas() entered');
    if (!this.canvasHost) {
      this.warn('Canvas', 'recreateViewportCanvas: canvasHost is null!');
      return;
    }
    const displaySize = getTargetDisplaySize();
    this.log('Canvas', 'recreateViewportCanvas: target display size is: %d x %d', displaySize.width, displaySize.height);

    const viewportCanvas = document.createElement('canvas');
    viewportCanvas.width = displaySize.width;
    viewportCanvas.height = displaySize.height;
    viewportCanvas.style.position = 'absolute';
    viewportCanvas.style.inset = '0';
    viewportCanvas.style.display = 'block';
    viewportCanvas.style.imageRendering = 'pixelated';

    this.canvasHost.replaceChildren();
    this.canvasHost.appendChild(viewportCanvas);
    this.viewportCanvas = viewportCanvas;
    this.log('Canvas', 'viewportCanvas created and added to DOM');
    this.applyDisplaySize(displaySize.width, displaySize.height);

    // Also recreate the splitCompare overlay canvas
    const overlayCanvas = document.createElement('canvas');
    overlayCanvas.style.position = 'absolute';
    overlayCanvas.style.inset = '0';
    overlayCanvas.style.display = 'none';
    overlayCanvas.style.pointerEvents = 'none';
    overlayCanvas.style.imageRendering = 'pixelated';
    this.canvasHost.appendChild(overlayCanvas);
    this.splitOverlayCanvas = overlayCanvas;
    this.splitOverlayCtx = overlayCanvas.getContext('2d');
    this.syncSplitOverlay();

    if (this.worker) {
      this.log('Canvas', 'worker is defined. Transferring control to offscreen...');
      try {
        const offscreen = viewportCanvas.transferControlToOffscreen();
        this.worker.postMessage({ type: 'initCanvas', canvas: offscreen }, [offscreen]);
        this.log('Canvas', 'canvas.transferControlToOffscreen() succeeded and message posted to worker');
      } catch (err) {
        this.error('Canvas', 'failed to transfer control to offscreen: %o', err);
      }
      
      // Force watermarks reset
      this.syncWatermarkPalette();
    } else {
      this.warn('Canvas', 'worker is null! Canvas control NOT transferred.');
    }
  }

  applyDisplaySize(width, height) {
    const safeWidth = Math.max(1, Math.floor(Number(width) || 1));
    const safeHeight = Math.max(1, Math.floor(Number(height) || 1));

    if (this.canvasHost) {
      this.canvasHost.style.width = `${safeWidth}px`;
      this.canvasHost.style.height = `${safeHeight}px`;
      const parent = this.canvasHost.parentElement;
      if (parent && parent.id === 'render') {
        parent.style.width = `${safeWidth}px`;
        parent.style.height = `${safeHeight}px`;
      }
    }

    const viewportCanvas = this.viewportCanvas;
    if (viewportCanvas) {
      viewportCanvas.style.width = `${safeWidth}px`;
      viewportCanvas.style.height = `${safeHeight}px`;
      viewportCanvas.style.imageRendering = 'pixelated';
    }

    const overlayCanvas = this.splitOverlayCanvas;
    if (overlayCanvas) {
      overlayCanvas.style.width = `${safeWidth}px`;
      overlayCanvas.style.height = `${safeHeight}px`;
      overlayCanvas.style.imageRendering = 'pixelated';
    }

    window.dispatchEvent(new CustomEvent('dither-render-ready', { detail: { width: safeWidth, height: safeHeight } }));
    window.dispatchEvent(new CustomEvent('split-compare-layout-changed'));
    return { width: safeWidth, height: safeHeight };
  }

  preserveVisibleOutput() {
    const ditherEnabled = useDitherStore.getState().enabled;
    const hasOutputCanvas = Boolean(this.outputCanvas);
    const expectedMode = ditherEnabled ? 'dither' : 'clean';
    this.outputReady = hasOutputCanvas && this.outputMode === expectedMode;
    this.syncVisibleLayer();
  }

  updateOutputTexture(data, width, height) {
    const pixelCount = Math.floor(data.length / 4);
    let safeWidth = Math.max(1, Math.floor(width));
    let safeHeight = Math.max(1, Math.floor(height));

    if (safeWidth * safeHeight !== pixelCount) {
      if (pixelCount % safeWidth === 0) {
        safeHeight = Math.floor(pixelCount / safeWidth);
      } else {
        safeWidth = Math.max(1, Math.floor(Math.sqrt(pixelCount)));
        while (safeWidth > 1 && pixelCount % safeWidth !== 0) {
          safeWidth -= 1;
        }
        safeHeight = Math.max(1, Math.floor(pixelCount / safeWidth));
      }
    }

    let canvas = this.outputCanvas;
    let context = this.outputContext;
    const needsFreshCanvas =
      !canvas ||
      !context ||
      canvas.width !== safeWidth ||
      canvas.height !== safeHeight;

    if (needsFreshCanvas) {
      canvas = document.createElement('canvas');
      canvas.width = safeWidth;
      canvas.height = safeHeight;
      context = canvas.getContext('2d', { willReadFrequently: true });

      if (!context) {
        throw new Error('Unable to initialize CPU dither output canvas context');
      }

      this.outputCanvas = canvas;
      this.outputContext = context;
    }

    context.putImageData(new ImageData(data, safeWidth, safeHeight), 0, 0);

    if (this.watermarkEnabled) {
      this.watermarkRenderer.drawToContext(context, safeWidth, safeHeight);
    }

    registerOutputCanvas(this.outputCanvas);
    return this.outputCanvas;
  }

  syncSplitOverlay() {
    const overlayCanvas = this.splitOverlayCanvas;
    if (!overlayCanvas) return;

    const showingOriginalOnly = Boolean(this.previewingOriginal);
    if (!showingOriginalOnly || !this.canvasHost) {
      overlayCanvas.style.display = 'none';
      return;
    }

    const ctx = this.splitOverlayCtx;
    if (!ctx) return;

    // Check if we have multi-frame media in useGifStore
    const gifState = useGifStore.getState();
    const currentFrame = (gifState.frames && gifState.frames.length > 0)
      ? gifState.frames[gifState.currentFrameIndex]
      : null;

    let sourceDrawable = this.splitOverlayImage || this.activeSource;

    if (currentFrame && currentFrame.pixels && currentFrame.width && currentFrame.height) {
      if (
        !this.frameSourceCanvas ||
        !this.frameSourceCtx ||
        this.frameSourceCanvas.width !== currentFrame.width ||
        this.frameSourceCanvas.height !== currentFrame.height
      ) {
        this.frameSourceCanvas = document.createElement('canvas');
        this.frameSourceCanvas.width = currentFrame.width;
        this.frameSourceCanvas.height = currentFrame.height;
        this.frameSourceCtx = this.frameSourceCanvas.getContext('2d');
      }
      this.frameSourceCtx.putImageData(
        new ImageData(currentFrame.pixels, currentFrame.width, currentFrame.height),
        0,
        0
      );
      sourceDrawable = this.frameSourceCanvas;
    }

    if (!sourceDrawable) {
      overlayCanvas.style.display = 'none';
      return;
    }

    const sourceDims = getDrawableDimensions(sourceDrawable);
    if (!sourceDims) {
      overlayCanvas.style.display = 'none';
      return;
    }

    const sizeState = useSizeStore.getState();
    const crop = sizeState.crop || {};

    const srcW = sourceDims.width;
    const srcH = sourceDims.height;
    const cropLeft = Math.max(0, Math.min(srcW - 1, Number(crop.left) || 0));
    const cropTop = Math.max(0, Math.min(srcH - 1, Number(crop.top) || 0));
    const cropRight = Math.max(0, Math.min(srcW - cropLeft - 1, Number(crop.right) || 0));
    const cropBottom = Math.max(0, Math.min(srcH - cropTop - 1, Number(crop.bottom) || 0));

    const sw = Math.max(1, srcW - cropLeft - cropRight);
    const sh = Math.max(1, srcH - cropTop - cropBottom);

    const outW = Math.max(1, Math.round(Number(sizeState.customSize?.customWidth) || sw));
    const outH = Math.max(1, Math.round(Number(sizeState.customSize?.customHeight) || sh));

    if (overlayCanvas.width !== outW || overlayCanvas.height !== outH) {
      overlayCanvas.width = outW;
      overlayCanvas.height = outH;
    }

    ctx.clearRect(0, 0, outW, outH);

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    ctx.drawImage(
      sourceDrawable,
      cropLeft,
      cropTop,
      sw,
      sh,
      0,
      0,
      outW,
      outH
    );
    ctx.restore();

    overlayCanvas.style.display = 'block';
  }

  syncVisibleLayer() {
    if (this.previewingOriginal) {
      this.syncSplitOverlay();
    } else {
      if (this.splitOverlayCanvas) {
        this.splitOverlayCanvas.style.display = 'none';
      }
    }

    const source = this.activeSource;
    if (source) {
      const sizeState = useSizeStore.getState();
      const sourceW = source.naturalWidth || source.width || 1;
      const sourceH = source.naturalHeight || source.height || 1;
      const crop = sizeState.crop || { top: 0, bottom: 0, left: 0, right: 0 };
      const croppedW = Math.max(1, sourceW - (crop.left || 0) - (crop.right || 0));
      const croppedH = Math.max(1, sourceH - (crop.top || 0) - (crop.bottom || 0));

      const customW = sizeState.customSize.customWidth || croppedW;
      const customH = sizeState.customSize.customHeight || croppedH;

      this.applyDisplaySize(customW, customH);
    }
  }

  syncWatermarkPalette() {
    const paletteState = usePaletteStore.getState();
    const { normalCanvas, miniCanvas } = this.watermarkRenderer.syncPalette(
      paletteState.colors,
      paletteState.colorCount,
    );

    const worker = this.worker;
    if (worker && normalCanvas && miniCanvas) {
      Promise.all([
        createImageBitmap(normalCanvas),
        createImageBitmap(miniCanvas),
      ]).then(([normalBitmap, miniBitmap]) => {
        if (worker === this.worker) {
          worker.postMessage({
            type: 'setWatermarks',
            normal: normalBitmap,
            mini: miniBitmap,
          }, [normalBitmap, miniBitmap]);
        }
      }).catch((e) => {
        this.error('Canvas', 'Failed to send watermarks to worker: %o', e);
      });
    }
  }

  cleanupWebcam() {
    if (this.webcamLoopTimer !== null) {
      window.clearTimeout(this.webcamLoopTimer);
      this.webcamLoopTimer = null;
    }

    const webcamVideo = this.webcamVideo;
    if (webcamVideo) {
      webcamVideo.pause();
      webcamVideo.srcObject = null;
      this.webcamVideo = null;
    }
    this.webcamCanvas = null;
    this.webcamCtx = null;
    this.isWebcamMode = false;
  }

  async initWebcam(lifecycleToken) {
    // A re-init (e.g. switching camera) must release the previous element and loop.
    this.cleanupWebcam();
    this.isWebcamMode = true;
    this.paletteFrozenForWebcam = false;

    const webcamStream = useWebcamStore.getState().stream;
    if (!webcamStream) {
      throw new Error('Camera stream is not available');
    }

    const video = document.createElement('video');
    video.setAttribute('playsinline', 'true');
    video.setAttribute('muted', 'true');
    video.setAttribute('autoplay', 'true');
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = webcamStream;

    if (video.readyState < 2) {
      await new Promise((resolve) => {
        const timeout = setTimeout(resolve, 1500);
        const onReady = () => {
          clearTimeout(timeout);
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('loadedmetadata', onReady);
          resolve();
        };
        video.addEventListener('loadeddata', onReady, { once: true });
        video.addEventListener('loadedmetadata', onReady, { once: true });
      });
    }

    try {
      await video.play();
    } catch {
      // Harmless if blocked or already playing
    }

    if (this.lifecycleToken !== lifecycleToken || this.disposed) {
      video.pause();
      video.srcObject = null;
      return null;
    }

    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const webcamCanvas = document.createElement('canvas');
    webcamCanvas.width = vw;
    webcamCanvas.height = vh;
    const webcamCtx = webcamCanvas.getContext('2d');
    if (!webcamCtx) throw new Error('Cannot get 2D context for webcam canvas');
    
    this.webcamMirror = Boolean(useWebcamStore.getState().mirrored);
    drawWebcamFrameToCanvas(video, webcamCanvas, webcamCtx, this.webcamMirror);

    this.webcamVideo = video;
    this.webcamCanvas = webcamCanvas;
    this.webcamCtx = webcamCtx;
    this.activeSource = webcamCanvas;
    this.originalUniqueColors = 0;

    // Start webcam loop
    const scheduleWebcamFrame = () => {
      if (this.disposed || this.lifecycleToken !== lifecycleToken) return;
      if (this.engineState !== 'STREAMING') {
        this.cleanupWebcam();
        return;
      }
      const { targetFps } = useWebcamStore.getState();
      const interval = Math.max(33, Math.round(1000 / targetFps));

      this.webcamLoopTimer = window.setTimeout(() => {
        this.webcamLoopTimer = null;
        if (this.disposed || this.lifecycleToken !== lifecycleToken) return;

        const v = this.webcamVideo;
        const c = this.webcamCanvas;
        const ctx = this.webcamCtx;

        if (v && c && ctx && v.readyState >= 2) {
          drawWebcamFrameToCanvas(v, c, ctx, this.webcamMirror);
          if (!useWebcamStore.getState().frameReady) {
            useWebcamStore.getState().setFrameReady(true);
          }
        }

        if (this.previewingOriginal) {
          this.syncSplitOverlay();
        }

        if (this.previewingOriginal) {
          this.syncSplitOverlay();
        }

        this.queueProcessing(false);
        scheduleWebcamFrame();
      }, interval);
    };

    this.setEngineState('STREAMING');
    scheduleWebcamFrame();
    return webcamCanvas;
  }

  swapSourceFrame(frameIndex) {
    const gifState = useGifStore.getState();
    const frame = gifState.frames?.[frameIndex];
    if (!frame || !frame.width || !frame.height || !frame.pixels) return;

    const currentSize = useSizeStore.getState().size;
    if (!currentSize || currentSize.width !== frame.width || currentSize.height !== frame.height) {
      useSizeStore.getState().setSize({ width: frame.width, height: frame.height }, { resetCustom: false });
      const displaySize = getTargetDisplaySize();
      this.applyDisplaySize(displaySize.width, displaySize.height);
    }

    // Always update raw frameSourceCanvas so activeSource and splitOverlayImage point to the current frame
    const needsFreshCanvas =
      !this.frameSourceCanvas ||
      !this.frameSourceCtx ||
      this.frameSourceCanvas.width !== frame.width ||
      this.frameSourceCanvas.height !== frame.height;

    if (needsFreshCanvas) {
      this.frameSourceCanvas = document.createElement('canvas');
      this.frameSourceCanvas.width = frame.width;
      this.frameSourceCanvas.height = frame.height;
      this.frameSourceCtx = this.frameSourceCanvas.getContext('2d');
    }

    if (this.frameSourceCtx && this.frameSourceCanvas) {
      this.frameSourceCtx.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0);
      this.activeSource = this.frameSourceCanvas;
      this.splitOverlayImage = this.frameSourceCanvas;
    }

    const cachedFrame = getRenderedFrame(gifState, frameIndex);
    const shouldForceRefresh = this.pendingPaletteRefresh;

    if (cachedFrame) {
      const cachedPixels = cachedFrame.pixels instanceof Uint8ClampedArray
        ? cachedFrame.pixels
        : new Uint8ClampedArray(cachedFrame.pixels || []);

      if (cachedPixels.length > 0) {
        this.updateOutputTexture(cachedPixels, cachedFrame.width, cachedFrame.height);
        this.outputMode = useDitherStore.getState().enabled ? 'dither' : 'clean';
        this.outputReady = true;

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
          originalUniqueColors: this.originalUniqueColors,
        });

        this.syncVisibleLayer();

        if (this.worker) {
          const pixelsCopy = new Uint8ClampedArray(cachedPixels);
          this.worker.postMessage({
            type: 'drawFrame',
            pixels: pixelsCopy.buffer,
            width: cachedFrame.width,
            height: cachedFrame.height,
            watermarkEnabled: this.watermarkEnabled,
          }, [pixelsCopy.buffer]);
        }

        if (shouldForceRefresh) {
          this.queueProcessing(true);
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

    if (this.previewingOriginal) {
      this.syncVisibleLayer();
    }

    this.queueProcessing(false);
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
    if (this.disposed || !this.worker || this.activeJobs > 0 || this.processingQueued || this.isWebcamMode) {
      return;
    }

    const gifState = useGifStore.getState();
    if (!gifState.frames || gifState.frames.length <= 1) {
      return;
    }

    const totalFrames = gifState.frames.length;
    // An export waiting on a frame goes first; otherwise start from the visible frame.
    const startIndex = Number.isInteger(this.priorityFrameIndex) ? this.priorityFrameIndex : gifState.currentFrameIndex;
    const currentActiveIndex = Math.max(0, Math.min(totalFrames - 1, Number(startIndex) || 0));
    let pendingIndex = -1;

    for (let offset = 0; offset < totalFrames; offset++) {
      const idx = (currentActiveIndex + offset) % totalFrames;
      if (getFrameStatus(gifState, idx) === 'pending') {
        pendingIndex = idx;
        break;
      }
    }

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
    if (this.disposed || !this.worker || this.activeJobs > 0 || this.processingQueued || this.isWebcamMode) {
      return;
    }

    const gifState = useGifStore.getState();
    const frame = gifState.frames?.[frameIndex];
    // Status is per origin, so a duplicate of a rendered frame is never pending.
    if (!frame || !frame.pixels || getFrameStatus(gifState, frameIndex) !== 'pending') {
      return;
    }

    const generationAtStart = this.idleGeneration;
    const worker = this.worker;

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
      this.disposed ||
      this.worker !== worker ||
      this.idleGeneration !== generationAtStart ||
      this.activeJobs > 0 ||
      this.processingQueued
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
    const job = this.createJob('idle', {
      worker,
      frameIndex,
      refreshPalette: false,
      ditherEnabled: Boolean(ditherState.enabled),
      skipStats: true,
    });

    try {
      const payload = this.buildJobPayload({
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
      this.error('Worker', 'Failed to dispatch idle frame job: %o', error);
      this.releaseJob(job.id, { revertFrame: true });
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

  /**
   * Draws a rendered frame as it appears in the viewer (watermark included)
   * onto a new canvas.
   */
  composeExportFrame(cachedFrame) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, cachedFrame.width);
    canvas.height = Math.max(1, cachedFrame.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');
    const pixels = cachedFrame.pixels instanceof Uint8ClampedArray
      ? cachedFrame.pixels
      : new Uint8ClampedArray(cachedFrame.pixels);
    ctx.putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0);
    if (this.watermarkEnabled) {
      this.watermarkRenderer.drawToContext(ctx, canvas.width, canvas.height);
    }
    return canvas;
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

export const ditherEngine = new DitherEngine();
