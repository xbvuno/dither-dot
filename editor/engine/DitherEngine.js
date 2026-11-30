import usePerformanceStore from '../stores/engine/performanceStore';
import useGifStore from '../stores/media/gifStore';
import useParamsStore from '../stores/data/paramsStore';
import useSizeStore from '../stores/media/sizeStore';
import { WEBCAM_SOURCE } from '../stores/media/webcamStore';
import useImageStore from '../stores/media/imageStore';
import useProcessingStore from '../stores/engine/processingStore';
import useWatermarkStore from '../stores/media/watermarkStore';
import useViewStore from '../stores/ui/viewStore';
import { notify } from '../stores/ui/popupStore';
import { TASK, beginTask, endTask } from '../stores/ui/taskStore';

import {
  registerPaletteReference,
  registerRenderSnapshot,
  registerOutputCanvas,
} from '../utils/canvasRegistry';

import {
  getTargetDisplaySize,
  loadTexture,
  countUniqueColorsFromImageSource,
} from '../utils/shaderHelpers';

import { EngineLogger } from './EngineLogger';
import { WorkerClient } from './WorkerClient';
import { RenderPipeline } from './RenderPipeline';
import { OutputSurface } from './OutputSurface';
import { FrameScheduler } from './FrameScheduler';
import { WebcamSource } from './WebcamSource';
import { EngineSubscriptions } from './engineSubscriptions';

import watermarkImage from "../assets/watermark/watermark.png";
import watermarkMiniImage from "../assets/watermark/watermark-mini.png";
import wallpaperImageInline from "../assets/wallpaper-mini.png?inline";

const VIEWER_LOADING_VISIBILITY_DELAY_MS = 100;

/**
 * Coordinator of the rendering engine. It owns the source lifecycle
 * (init / detach / destroy, lifecycleToken) and the state shared by its parts;
 * the work itself lives in:
 *  - workerClient       WorkerClient: the dither worker, job records, restarts
 *  - pipeline           RenderPipeline: render queue, dispatch, result handling
 *  - surface            OutputSurface: viewport/output canvases, overlay, watermark
 *  - frames             FrameScheduler: animation frames, idle renders, export waits
 *  - webcam             WebcamSource: camera video -> canvas loop
 *  - storeSubscriptions EngineSubscriptions: store listeners, render-settings key
 */
class DitherEngine {
  constructor() {
    this.activeSource = null;
    this.activeSourceImg = null;
    this.originalUniqueColors = 0;
    this.previewingOriginal = false;

    this.isWebcamMode = false;
    this.paletteFrozenForWebcam = false;
    this.watermarkEnabled = false;
    this.disposed = false;

    this.lifecycleToken = 0;
    this.viewerLoadingTimer = null;
    this.sourceLoadTaskId = null;
    this.lastSizedSourceImg = null;

    this.engineState = 'IDLE';

    this.workerClient = new WorkerClient({
      log: (...args) => this.log(...args),
      warn: (...args) => this.warn(...args),
      error: (...args) => this.error(...args),
      createWorker: () => new Worker(new URL('../workers/ditherWorker.js', import.meta.url), { type: 'module' }),
      isDebugEnabled: () => this.debugEnabled,
      isDisposed: () => this.disposed,
      getGifState: () => useGifStore.getState(),
      getIdleGeneration: () => this.frames.idleGeneration,
      setProcessingDelta: (delta) => this.pipeline.setProcessingDelta(delta),
      scheduleIdleFrameRender: () => this.frames.scheduleIdleFrameRender(),
      handleMessage: (data) => this.pipeline.handleWorkerMessage(data),
      onMessageFailed: () => {
        usePerformanceStore.getState().setCurrentPhase(null);
        this.surface.preserveVisibleOutput();
        if (this.pipeline.processingQueued) this.pipeline.queueProcessing(false);
      },
      onWorkerLost: () => {
        this.frames.cancelIdleFrameRender();
        usePerformanceStore.getState().setCurrentPhase(null);
        usePerformanceStore.getState().recordPipelineComplete();
      },
      onRestartLimitReached: () => {
        this.setEngineState('ERROR');
        this.surface.preserveVisibleOutput();
        notify('The rendering engine keeps failing. Try a smaller output size or reload the page.', 'error');
      },
      onWorkerRestarted: () => {
        // Recreate viewport canvas because old one's control was permanently transferred to crashed worker
        this.surface.recreateViewportCanvas();
        this.surface.preserveVisibleOutput();
        this.pipeline.queueProcessing(true);
      },
    });
    this.pipeline = new RenderPipeline(this);
    this.surface = new OutputSurface(this);
    this.frames = new FrameScheduler(this);
    this.webcam = new WebcamSource(this);
    this.storeSubscriptions = new EngineSubscriptions(this);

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

  // Read-only shortcuts for debugging from the console (window.ditherEngine).
  get worker() {
    return this.workerClient.worker;
  }

  get jobs() {
    return this.workerClient.jobs;
  }

  get outputCanvas() {
    return this.surface.outputCanvas;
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
    if (this.workerClient.worker) {
      this.workerClient.worker.postMessage({ type: 'setLogging', enabled: this.debugEnabled });
    }
  }

  setEngineState(nextState) {
    const prevState = this.engineState;
    if (prevState !== nextState) {
      this.engineState = nextState;
      this.log('FSM', 'State transitioned: %s -> %s', prevState, nextState);
      if ((nextState === 'READY' || nextState === 'STREAMING') && this.pipeline.processingQueued) {
        this.pipeline.queueProcessing(false);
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

  detach(canvasHost) {
    if (this.surface.canvasHost === canvasHost) {
      this.surface.canvasHost = null;
    }
  }

  async init(canvasHost, sourceImg) {
    const surface = this.surface;
    const workerClient = this.workerClient;
    this.log('Pipeline', 'init() entered. sourceImg type/details: %s', typeof sourceImg === 'string' ? sourceImg.slice(0, 50) + "..." : typeof sourceImg);

    // If the engine is already initialized with this exact source, just re-attach the canvas host without re-running pipeline or resetting frames!
    if (workerClient.worker && this.activeSourceImg === sourceImg && !this.disposed && (this.engineState === 'READY' || this.engineState === 'STREAMING')) {
      surface.canvasHost = canvasHost;
      surface.recreateViewportCanvas();

      if (!this.storeSubscriptions.active) {
        this.storeSubscriptions.setup();
      }

      const gifState = useGifStore.getState();
      if ((gifState.frames?.length || 0) > 1) {
        this.frames.swapSourceFrame(gifState.currentFrameIndex);
      } else if (surface.outputCanvas && surface.outputContext && surface.outputReady) {
        // Redraw cached output directly onto the new viewport canvas
        const imgData = surface.outputContext.getImageData(0, 0, surface.outputCanvas.width, surface.outputCanvas.height);
        const copy = new Uint8ClampedArray(imgData.data);
        workerClient.worker.postMessage({
          type: 'drawFrame',
          pixels: copy.buffer,
          width: surface.outputCanvas.width,
          height: surface.outputCanvas.height,
          watermarkEnabled: this.watermarkEnabled,
        }, [copy.buffer]);
        surface.syncVisibleLayer();
      } else {
        surface.syncVisibleLayer();
        this.pipeline.queueProcessing(true);
      }

      this.clearViewerLoadingTimer();
      useImageStore.getState().setEngineReady(true);
      return;
    }

    surface.canvasHost = canvasHost;
    this.disposed = false;
    // The old worker is about to be terminated: forget its jobs (and their
    // timeouts) so nothing from the previous source can touch the new worker.
    workerClient.releaseAllJobs({ revertFrames: true });
    this.frames.cancelIdleFrameRender();
    this.pipeline.reset();
    const lifecycleToken = ++this.lifecycleToken;

    this.clearViewerLoadingTimer();
    // Only show the source spinner if loading takes noticeably long.
    this.viewerLoadingTimer = window.setTimeout(() => {
      this.viewerLoadingTimer = null;
      if (this.lifecycleToken !== lifecycleToken || this.disposed) return;
      this.sourceLoadTaskId = beginTask(TASK.SOURCE_LOAD, 'Loading source');
    }, VIEWER_LOADING_VISIBILITY_DELAY_MS);

    // Clean up previous worker and subscriptions if re-initializing with new source
    this.storeSubscriptions.clear();
    if (workerClient.worker) {
      workerClient.worker.terminate();
      workerClient.worker = null;
    }

    // Initialize worker
    workerClient.startWorker();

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
        texture = await this.webcam.initWebcam(lifecycleToken);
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
      surface.recreateViewportCanvas();

      if (!this.isWebcamMode) {
        const overlayImg = new Image();
        overlayImg.crossOrigin = 'anonymous';
        overlayImg.onload = () => {
          if (this.lifecycleToken !== lifecycleToken || this.disposed) return;
          surface.syncSplitOverlay();
        };
        overlayImg.src = sourceImg;
        surface.splitOverlayImage = overlayImg;
      } else {
        surface.splitOverlayImage = texture;
      }

      surface.watermarkRenderer.normalImg = watermarkTexture;
      surface.watermarkRenderer.miniImg = watermarkMiniTexture;
      surface.syncWatermarkPalette();

      const initialDisplaySize = getTargetDisplaySize();
      surface.applyDisplaySize(initialDisplaySize.width, initialDisplaySize.height);

      const initParams = useParamsStore.getState();
      this.storeSubscriptions.previousColorParams = {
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

      surface.syncVisibleLayer();

      // Setup store subscriptions
      this.storeSubscriptions.setup();

      const currentGifState = useGifStore.getState();
      if ((currentGifState.frames?.length || 0) > 1) {
        this.storeSubscriptions.previousGifState = {
          frames: currentGifState.frames,
          currentFrameIndex: currentGifState.currentFrameIndex,
        };
        this.frames.swapSourceFrame(currentGifState.currentFrameIndex);
      }

      // Only now is the engine fully wired for this source. Marking READY any
      // earlier lets a concurrent init() take the fast path half-way through.
      if (!this.isWebcamMode) {
        this.setEngineState('READY');
      }

      // Trigger initial processing
      this.pipeline.queueProcessing(true);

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

  destroy() {
    this.setEngineState('IDLE');
    this.disposed = true;

    // Palette debounce, store subscriptions and event listeners
    this.storeSubscriptions.dispose();

    // Terminate worker
    if (this.workerClient.worker) {
      try {
        this.workerClient.worker.terminate();
      } catch (e) {
        this.error('Pipeline', 'Error terminating worker: %o', e);
      }
      this.workerClient.worker = null;
    }

    this.workerClient.releaseAllJobs({ revertFrames: true });
    this.frames.cancelIdleFrameRender();

    this.pipeline.dispose();

    // Clean up webcam
    this.webcam.cleanupWebcam();

    // Clean up canvas registry
    registerPaletteReference(null);
    registerOutputCanvas(null);
    registerRenderSnapshot({ uniqueColors: 0, originalUniqueColors: 0 });

    this.clearViewerLoadingTimer();
    useProcessingStore.getState().setRenderProcessing(false);

    // Reset references
    this.surface.reset();
    this.activeSource = null;
  }

  /* ------------------------------------------------------------------------ */
  /* Export API: read rendered frames without touching the visible frame.      */
  /* ------------------------------------------------------------------------ */

  /** See FrameScheduler.waitForRenderedFrame. */
  waitForRenderedFrame(frameIndex, options) {
    return this.frames.waitForRenderedFrame(frameIndex, options);
  }

  /** See OutputSurface.composeExportFrame. */
  composeExportFrame(cachedFrame) {
    return this.surface.composeExportFrame(cachedFrame);
  }
}

export const ditherEngine = new DitherEngine();
