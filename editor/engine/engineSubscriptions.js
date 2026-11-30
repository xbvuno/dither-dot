import usePaletteStore, { EXTRACT_METHOD } from '../stores/data/paletteStore';
import useDitherStore from '../stores/engine/ditherStore';
import useGifStore from '../stores/media/gifStore';
import useParamsStore from '../stores/data/paramsStore';
import useSizeStore from '../stores/media/sizeStore';
import useWebcamStore, { WEBCAM_SOURCE } from '../stores/media/webcamStore';
import useImageStore from '../stores/media/imageStore';
import useWatermarkStore from '../stores/media/watermarkStore';
import useViewStore from '../stores/ui/viewStore';
import { resetToDefault as resetSourceToDefault } from '../services/mediaService';
import { drawWebcamFrameToCanvas } from '../utils/shaderHelpers';

/**
 * Store and window listeners of the engine, plus the previous-state snapshots
 * they diff against. getRenderSettingsKey is the single frame-invalidation
 * point: animation frames become pending only when that key changes.
 */
export class EngineSubscriptions {
  constructor(engine) {
    this.engine = engine;

    this.subscriptions = [];

    /** Last getRenderSettingsKey(); frames become pending when it changes. */
    this.renderSettingsKey = null;
    this.previousColorParams = null;
    this.previousDitherState = null;
    this.previousPaletteState = undefined;
    this.previousSizeState = undefined;
    this.previousWebcamState = undefined;
    this.previousGifState = undefined;
    this.selectionPaletteDebounceTimer = undefined;
  }

  get active() {
    return this.subscriptions.length > 0;
  }

  clear() {
    this.subscriptions.forEach((unsub) => {
      try {
        if (typeof unsub === 'function') unsub();
      } catch {
        // ignore
      }
    });
    this.subscriptions = [];
  }

  /** Engine destroy: stops the pending palette debounce and every listener. */
  dispose() {
    if (this.selectionPaletteDebounceTimer) {
      clearTimeout(this.selectionPaletteDebounceTimer);
      this.selectionPaletteDebounceTimer = null;
    }

    // Unsubscribe from all stores and event listeners
    for (const unsubscribe of this.subscriptions) {
      unsubscribe();
    }
    this.subscriptions = [];
  }

  /**
   * Everything that changes the rendered pixels, derived from the payload the
   * worker receives: a setting cannot affect the output without also
   * changing this key, so frames are never left stale by a forgotten check.
   */
  getRenderSettingsKey() {
    const payload = this.engine.pipeline.buildJobPayload({ jobId: 0, source: null, sourceWidth: 0, sourceHeight: 0 });
    delete payload.jobId;
    delete payload.source;
    delete payload.skipStats;
    delete payload.forceCpu; // same output on CPU and GPU
    payload.noise = { ...payload.noise, noisePhase: 0 };
    // Read the store, not engine.watermarkEnabled: its own subscription may run after this one.
    payload.watermarkEnabled = Boolean(useWatermarkStore.getState().enabled);
    return JSON.stringify(payload);
  }

  setup() {
    const engine = this.engine;
    const surface = engine.surface;
    const pipeline = engine.pipeline;
    const webcam = engine.webcam;

    // Single invalidation point for animation frames: subscribed first, so it
    // runs before the per-store listeners below queue their render.
    this.renderSettingsKey = this.getRenderSettingsKey();
    const onRenderSettingsChange = () => {
      const key = this.getRenderSettingsKey();
      if (key === this.renderSettingsKey) return;
      this.renderSettingsKey = key;
      engine.frames.markGifFramesPending();
      pipeline.queueProcessing(false);
    };
    [useParamsStore, usePaletteStore, useDitherStore, useSizeStore, useWatermarkStore].forEach((store) => {
      this.subscriptions.push(store.subscribe(onRenderSettingsChange));
    });

    this.subscriptions.push(
      useViewStore.subscribe((state) => {
        const showingOriginal = Boolean(state.previewingOriginal);
        engine.previewingOriginal = showingOriginal;
        surface.syncVisibleLayer();
        if (!showingOriginal && pipeline.processingQueued) {
          pipeline.queueProcessing(false);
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
          pipeline.queueProcessing(true);
        } else if (histogramToggledOn) {
          pipeline.queueProcessing(true);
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

        surface.syncWatermarkPalette();
        surface.syncVisibleLayer();

        const shouldRefreshPalette =
          state.method !== EXTRACT_METHOD.CUSTOM && (methodChanged || colorCountChanged || samplingAccuracyChanged || sampleFrameModeChanged);
        pipeline.queueProcessing(shouldRefreshPalette);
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

        surface.preserveVisibleOutput();
        pipeline.queueProcessing(false);
      })
    );

    this.subscriptions.push(
      useSizeStore.subscribe((state) => {
        const source = engine.activeSource;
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

        if (engine.isWebcamMode) {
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

        surface.applyDisplaySize(w, h);
        surface.syncSplitOverlay();

        pipeline.queueProcessing(true);
      })
    );

    this.subscriptions.push(
      useWatermarkStore.subscribe((state) => {
        const nextEnabled = Boolean(state.enabled);
        if (engine.watermarkEnabled === nextEnabled) return;
        engine.watermarkEnabled = nextEnabled;
        surface.syncWatermarkPalette();
        pipeline.queueProcessing(false);
      })
    );

    this.subscriptions.push(
      useWebcamStore.subscribe((state) => {
        const prevState = this.previousWebcamState || {};
        const streamChanged = state.stream !== prevState.stream && state.active && Boolean(state.stream);
        const mirroredChanged = state.mirrored !== prevState.mirrored;
        const becameInactive = prevState.active && !state.active;

        this.previousWebcamState = { mirrored: state.mirrored, active: state.active, stream: state.stream };

        if (streamChanged && engine.isWebcamMode && webcam.webcamVideo && state.stream) {
          webcam.webcamVideo.srcObject = state.stream;
          webcam.webcamVideo.play().catch(() => {});
        }

        if (mirroredChanged) {
          webcam.webcamMirror = Boolean(state.mirrored);
          const video = webcam.webcamVideo;
          const canvas = webcam.webcamCanvas;
          const ctx = webcam.webcamCtx;

          if (video && canvas && ctx && video.readyState >= 2) {
            drawWebcamFrameToCanvas(video, canvas, ctx, webcam.webcamMirror);
          }

          if (engine.isWebcamMode) {
            pipeline.queueProcessing(false);
          }
        }

        if (becameInactive && engine.isWebcamMode) {
          webcam.cleanupWebcam();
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
          engine.frames.swapSourceFrame(state.currentFrameIndex);
        }

        // If in SELECTED sample mode and selection changed, regenerate palette with debounce
        if (selectionChanged && usePaletteStore.getState().sampleFrameMode === 'selected' && usePaletteStore.getState().method !== EXTRACT_METHOD.CUSTOM) {
          if (this.selectionPaletteDebounceTimer) {
            clearTimeout(this.selectionPaletteDebounceTimer);
          }
          this.selectionPaletteDebounceTimer = setTimeout(() => {
            usePaletteStore.getState().generatePalette().catch((err) => {
              engine.error('Palette', 'Selection change palette generation failed: %o', err);
            });
          }, 150);
        }
      })
    );

    // Register window layout listener
    let isLayoutChanging = false;
    const handleLayoutChange = () => {
      if (isLayoutChanging) return;
      if (!engine.previewingOriginal) return;
      isLayoutChanging = true;
      try {
        surface.syncVisibleLayer();
        surface.syncSplitOverlay();
      } finally {
        isLayoutChanging = false;
      }
    };
    window.addEventListener('split-compare-layout-changed', handleLayoutChange);
    this.subscriptions.push(() => {
      window.removeEventListener('split-compare-layout-changed', handleLayoutChange);
    });
  }
}
