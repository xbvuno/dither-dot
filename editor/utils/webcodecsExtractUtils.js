import { WebDemuxer } from 'web-demuxer';
import { createInstanceId, createOriginId } from '../stores/media/gifStore';

/**
 * Checks if the browser natively supports WebCodecs (VideoDecoder & EncodedVideoChunk).
 */
export function isWebCodecsSupported() {
  return (
    typeof window !== 'undefined' &&
    typeof window.VideoDecoder === 'function' &&
    typeof window.EncodedVideoChunk === 'function'
  );
}

/**
 * High-speed video frame extraction using WebCodecs VideoDecoder + WebDemuxer (WASM).
 * Achieves hardware-accelerated decoding at 150-300+ FPS directly on the GPU.
 */
export async function extractFramesWithWebCodecs(
  fileOrBlob,
  {
    startTime = 0,
    endTime = null,
    scale = 1,
    fps = 20,
    maxFrames = Infinity,
    crop = null,
    onProgress = null,
  } = {}
) {
  if (!isWebCodecsSupported()) {
    throw new Error('Your browser does not support VideoDecoder');
  }

  // Point to local public WASM file served by the application
  const wasmFilePath = `${window.location.origin}/wasm/web-demuxer.wasm`;
  const demuxer = new WebDemuxer({ wasmFilePath });
  let decoder = null;

  try {
    await demuxer.load(fileOrBlob);

    const mediaInfo = await demuxer.getMediaInfo();
    const videoStream = mediaInfo?.streams?.find((s) => s.codec_type_string === 'video');
    const fallbackWidth = videoStream?.width || 640;
    const fallbackHeight = videoStream?.height || 480;
    const totalDuration = Number.isFinite(mediaInfo?.duration) && mediaInfo.duration > 0
      ? mediaInfo.duration
      : 1;

    let decoderConfig = await demuxer.getDecoderConfig('video');
    if (!decoderConfig) {
      throw new Error('Could not extract video decoder configuration from container.');
    }

    // Verify decoder configuration with the browser hardware decoder
    let isSupported = false;
    try {
      const check = await VideoDecoder.isConfigSupported(decoderConfig);
      isSupported = Boolean(check?.supported);
    } catch {
      isSupported = false;
    }

    if (!isSupported) {
      // Clean non-standard metadata fields that some browser engines reject
      const cleanConfig = {
        codec: decoderConfig.codec,
        codedWidth: decoderConfig.codedWidth,
        codedHeight: decoderConfig.codedHeight,
        ...(decoderConfig.description ? { description: decoderConfig.description } : {}),
        ...(decoderConfig.colorSpace ? { colorSpace: decoderConfig.colorSpace } : {}),
        ...(decoderConfig.rotation != null ? { rotation: decoderConfig.rotation } : {}),
        ...(decoderConfig.flip != null ? { flip: decoderConfig.flip } : {}),
      };
      const check = await VideoDecoder.isConfigSupported(cleanConfig);
      if (!check?.supported) {
        throw new Error(`Video codec "${decoderConfig.codec}" is not supported by your browser.`);
      }
      decoderConfig = cleanConfig;
    }

    const startSec = Math.max(0, Math.min(totalDuration, Number(startTime) || 0));
    const endSec = Math.max(startSec + 0.05, Math.min(totalDuration, endTime != null ? Number(endTime) : totalDuration));
    const rangeDuration = endSec - startSec;

    let effectiveFps = Math.max(1, Math.min(120, Number(fps) || 20));
    let estimatedCount = Math.ceil(rangeDuration * effectiveFps);

    if (Number.isFinite(maxFrames) && estimatedCount > maxFrames) {
      effectiveFps = maxFrames / rangeDuration;
      estimatedCount = maxFrames;
    }

    const clampedScale = Math.max(0.05, Math.min(1, Number(scale) || 1));

    // Output geometry is resolved from the first decoded frame, not from the container:
    // rotated videos (e.g. portrait phone footage) are decoded and drawn already oriented,
    // and the frame's display size reflects that orientation while the container's
    // width/height do not. The display size is also the coordinate space of the
    // <video> preview the crop was drawn on.
    let canvas = null;
    let ctx = null;
    let cropX = 0;
    let cropY = 0;
    let cropW = 0;
    let cropH = 0;
    let targetWidth = 0;
    let targetHeight = 0;

    const setupTarget = (videoFrame) => {
      const naturalWidth = videoFrame.displayWidth || fallbackWidth;
      const naturalHeight = videoFrame.displayHeight || fallbackHeight;

      cropX = crop ? Math.max(0, Math.min(naturalWidth - 1, Math.round(crop.x))) : 0;
      cropY = crop ? Math.max(0, Math.min(naturalHeight - 1, Math.round(crop.y))) : 0;
      cropW = crop ? Math.max(1, Math.min(naturalWidth - cropX, Math.round(crop.width))) : naturalWidth;
      cropH = crop ? Math.max(1, Math.min(naturalHeight - cropY, Math.round(crop.height))) : naturalHeight;

      targetWidth = Math.max(1, Math.round(cropW * clampedScale));
      targetHeight = Math.max(1, Math.round(cropH * clampedScale));

      canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Canvas 2D context creation failed.');
      }
    };

    const frameDelay = Math.max(20, Math.round(1000 / effectiveFps));
    const frames = [];

    const targetStepUs = (1 / effectiveFps) * 1_000_000;
    const startUs = startSec * 1_000_000;
    const endUs = endSec * 1_000_000;
    let nextTargetUs = startUs;

    let decoderError = null;
    let wakeBackpressure = null;
    let rangeDone = false;

    decoder = new VideoDecoder({
      output: (videoFrame) => {
        try {
          const ts = videoFrame.timestamp;

          // Ignore reference frames before start time
          if (ts < startUs - 1000) {
            return;
          }

          // Stop at the (exclusive) end time or once maxFrames is reached
          if (ts >= endUs - 1000 || frames.length >= maxFrames) {
            // Frames are output in presentation order: nothing later belongs to the range
            rangeDone = true;
            return;
          }

          // No sampling slot left inside the range (avoids one extra trailing frame)
          if (frames.length > 0 && nextTargetUs >= endUs - 1000) {
            return;
          }

          // Sample frame if it's the very first frame or if close to next target timestamp
          const shouldCapture = frames.length === 0 || ts >= nextTargetUs - (targetStepUs * 0.45);

          if (shouldCapture) {
            if (!ctx) setupTarget(videoFrame);
            ctx.clearRect(0, 0, targetWidth, targetHeight);
            ctx.drawImage(
              videoFrame,
              cropX,
              cropY,
              cropW,
              cropH,
              0,
              0,
              targetWidth,
              targetHeight
            );

            const imgData = ctx.getImageData(0, 0, targetWidth, targetHeight);
            frames.push({
              id: createInstanceId(),
              originId: createOriginId(),
              width: targetWidth,
              height: targetHeight,
              pixels: new Uint8ClampedArray(imgData.data),
              delay: frameDelay,
            });

            nextTargetUs = Math.max(nextTargetUs + targetStepUs, ts + (targetStepUs * 0.5));

            onProgress?.({
              current: frames.length,
              total: estimatedCount,
              percent: Math.min(100, Math.round((frames.length / estimatedCount) * 100)),
            });
          }
        } catch (err) {
          decoderError = decoderError || err;
          wakeBackpressure?.();
        } finally {
          // VideoFrame must be closed immediately to prevent GPU memory starvation
          videoFrame.close();
        }
      },
      error: (e) => {
        decoderError = decoderError || e;
        // Unblock the read loop if it is waiting on the decode queue
        wakeBackpressure?.();
      },
    });

    decoder.configure(decoderConfig);

    // The demuxer applies the end bound in decode order, which drops the last frames of
    // the range on streams with B-frames. Read past the end and stop on presentation time.
    const readEndSec = Math.min(totalDuration, endSec + 1);
    const stream = demuxer.read('video', startSec, readEndSec);
    const reader = stream.getReader();

    while (true) {
      if (decoderError) throw decoderError;

      // Natural backpressure: wait if decoder queue has more than 30 frames pending
      if (decoder.decodeQueueSize > 30) {
        await new Promise((resolve) => {
          wakeBackpressure = () => {
            wakeBackpressure = null;
            decoder.ondequeue = null;
            resolve();
          };
          decoder.ondequeue = wakeBackpressure;
        });
        if (decoderError) throw decoderError;
      }

      const { done, value: chunk } = await reader.read();
      if (done) break;
      if (chunk) {
        decoder.decode(chunk);
      }
      if (frames.length >= maxFrames || rangeDone) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
      }
    }

    await decoder.flush();

    if (decoderError) throw decoderError;

    if (frames.length === 0) {
      throw new Error('No frames could be decoded from video.');
    }

    return {
      frames,
      width: targetWidth,
      height: targetHeight,
      duration: rangeDuration,
      fps: effectiveFps,
    };
  } finally {
    try {
      if (decoder && decoder.state !== 'closed') decoder.close();
    } catch {
      // ignore
    }
    try {
      demuxer.destroy();
    } catch {
      // ignore
    }
  }
}
