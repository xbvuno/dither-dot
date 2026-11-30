import usePaletteStore from '../stores/data/paletteStore';
import useDitherStore from '../stores/engine/ditherStore';
import useGifStore from '../stores/media/gifStore';
import useSizeStore from '../stores/media/sizeStore';
import { registerOutputCanvas } from '../utils/canvasRegistry';
import { getTargetDisplaySize, getDrawableDimensions } from '../utils/shaderHelpers';
import { WatermarkRenderer } from './WatermarkRenderer';

/**
 * Everything the engine draws on the page or hands out as pixels: the
 * viewport canvas (rendered by the worker through an OffscreenCanvas), the
 * main-thread copy of the last output (outputCanvas), the "show original"
 * split overlay and the watermark.
 */
export class OutputSurface {
  constructor(engine) {
    this.engine = engine;

    this.canvasHost = null;
    this.viewportCanvas = null;
    this.splitOverlayCanvas = null;
    this.splitOverlayCtx = null;
    this.splitOverlayImage = null;

    this.outputCanvas = null;
    this.outputContext = null;
    this.outputReady = false;
    this.outputMode = 'none';

    // Raw pixels of the current animation frame (also the active source while
    // a multi-frame source is loaded, see FrameScheduler.swapSourceFrame).
    this.frameSourceCanvas = null;
    this.frameSourceCtx = null;

    this.watermarkRenderer = new WatermarkRenderer();
  }

  /** Drops every DOM/canvas reference (engine destroy). */
  reset() {
    this.canvasHost = null;
    this.viewportCanvas = null;
    this.splitOverlayCanvas = null;
    this.splitOverlayCtx = null;
    this.splitOverlayImage = null;
    this.outputCanvas = null;
    this.outputContext = null;
    this.outputReady = false;
    this.outputMode = 'none';
  }

  recreateViewportCanvas() {
    const engine = this.engine;
    engine.log('Canvas', 'recreateViewportCanvas() entered');
    if (!this.canvasHost) {
      engine.warn('Canvas', 'recreateViewportCanvas: canvasHost is null!');
      return;
    }
    const displaySize = getTargetDisplaySize();
    engine.log('Canvas', 'recreateViewportCanvas: target display size is: %d x %d', displaySize.width, displaySize.height);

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
    engine.log('Canvas', 'viewportCanvas created and added to DOM');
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

    const worker = engine.workerClient.worker;
    if (worker) {
      engine.log('Canvas', 'worker is defined. Transferring control to offscreen...');
      try {
        const offscreen = viewportCanvas.transferControlToOffscreen();
        worker.postMessage({ type: 'initCanvas', canvas: offscreen }, [offscreen]);
        engine.log('Canvas', 'canvas.transferControlToOffscreen() succeeded and message posted to worker');
      } catch (err) {
        engine.error('Canvas', 'failed to transfer control to offscreen: %o', err);
      }

      // Force watermarks reset
      this.syncWatermarkPalette();
    } else {
      engine.warn('Canvas', 'worker is null! Canvas control NOT transferred.');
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

    if (this.engine.watermarkEnabled) {
      this.watermarkRenderer.drawToContext(context, safeWidth, safeHeight);
    }

    registerOutputCanvas(this.outputCanvas);
    return this.outputCanvas;
  }

  syncSplitOverlay() {
    const overlayCanvas = this.splitOverlayCanvas;
    if (!overlayCanvas) return;

    const showingOriginalOnly = Boolean(this.engine.previewingOriginal);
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

    let sourceDrawable = this.splitOverlayImage || this.engine.activeSource;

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
    if (this.engine.previewingOriginal) {
      this.syncSplitOverlay();
    } else {
      if (this.splitOverlayCanvas) {
        this.splitOverlayCanvas.style.display = 'none';
      }
    }

    const source = this.engine.activeSource;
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
    const engine = this.engine;
    const paletteState = usePaletteStore.getState();
    const { normalCanvas, miniCanvas } = this.watermarkRenderer.syncPalette(
      paletteState.colors,
      paletteState.colorCount,
    );

    const worker = engine.workerClient.worker;
    if (worker && normalCanvas && miniCanvas) {
      Promise.all([
        createImageBitmap(normalCanvas),
        createImageBitmap(miniCanvas),
      ]).then(([normalBitmap, miniBitmap]) => {
        if (worker === engine.workerClient.worker) {
          worker.postMessage({
            type: 'setWatermarks',
            normal: normalBitmap,
            mini: miniBitmap,
          }, [normalBitmap, miniBitmap]);
        }
      }).catch((e) => {
        engine.error('Canvas', 'Failed to send watermarks to worker: %o', e);
      });
    }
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
    if (this.engine.watermarkEnabled) {
      this.watermarkRenderer.drawToContext(ctx, canvas.width, canvas.height);
    }
    return canvas;
  }
}
