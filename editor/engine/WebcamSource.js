import useWebcamStore from '../stores/media/webcamStore';
import { drawWebcamFrameToCanvas } from '../utils/shaderHelpers';

/**
 * Webcam source: a hidden <video> playing the camera stream, copied into a
 * canvas (the engine's active source) on a timer at the target FPS, each copy
 * queueing a render.
 */
export class WebcamSource {
  constructor(engine) {
    this.engine = engine;

    this.webcamVideo = null;
    this.webcamCanvas = null;
    this.webcamCtx = null;
    this.webcamLoopTimer = null;
    this.webcamMirror = false;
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
    this.engine.isWebcamMode = false;
  }

  async initWebcam(lifecycleToken) {
    const engine = this.engine;
    // A re-init (e.g. switching camera) must release the previous element and loop.
    this.cleanupWebcam();
    engine.isWebcamMode = true;
    engine.paletteFrozenForWebcam = false;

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

    if (engine.lifecycleToken !== lifecycleToken || engine.disposed) {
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
    engine.activeSource = webcamCanvas;
    engine.originalUniqueColors = 0;

    // Start webcam loop
    const scheduleWebcamFrame = () => {
      if (engine.disposed || engine.lifecycleToken !== lifecycleToken) return;
      if (engine.engineState !== 'STREAMING') {
        this.cleanupWebcam();
        return;
      }
      const { targetFps } = useWebcamStore.getState();
      const interval = Math.max(33, Math.round(1000 / targetFps));

      this.webcamLoopTimer = window.setTimeout(() => {
        this.webcamLoopTimer = null;
        if (engine.disposed || engine.lifecycleToken !== lifecycleToken) return;

        const v = this.webcamVideo;
        const c = this.webcamCanvas;
        const ctx = this.webcamCtx;

        if (v && c && ctx && v.readyState >= 2) {
          drawWebcamFrameToCanvas(v, c, ctx, this.webcamMirror);
          if (!useWebcamStore.getState().frameReady) {
            useWebcamStore.getState().setFrameReady(true);
          }
        }

        if (engine.previewingOriginal) {
          engine.surface.syncSplitOverlay();
        }

        if (engine.previewingOriginal) {
          engine.surface.syncSplitOverlay();
        }

        engine.pipeline.queueProcessing(false);
        scheduleWebcamFrame();
      }, interval);
    };

    engine.setEngineState('STREAMING');
    scheduleWebcamFrame();
    return webcamCanvas;
  }
}
