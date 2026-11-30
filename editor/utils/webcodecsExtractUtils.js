import { WebDemuxer } from 'web-demuxer';
import { createInstanceId, createOriginId } from '../stores/media/gifStore';

/**
 * Upper bound for the raw RGBA pixels of one video import (frames are kept
 * uncompressed in memory, and the dither cache roughly doubles that).
 */
export const MAX_EXTRACT_BYTES = 1024 * 1024 * 1024;

/** No single demuxer/decoder step may stall longer than this. */
const STALL_TIMEOUT_MS = 20000;
/** Loading the WASM demuxer and probing the container. */
const LOAD_TIMEOUT_MS = 30000;

const BYTES_PER_MB = 1024 * 1024;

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

export function createAbortError() {
  return new DOMException('Video import was cancelled.', 'AbortError');
}

export function isAbortError(err) {
  return Boolean(err) && err.name === 'AbortError';
}

/** Raw RGBA bytes needed to hold `frameCount` frames of `width` x `height`. */
export function estimateExtractBytes(frameCount, width, height) {
  const count = Math.max(0, Number(frameCount) || 0);
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  return count * w * h * 4;
}

export function memoryCapMessage(frameCount, width, height, maxBytes = MAX_EXTRACT_BYTES) {
  const neededMb = Math.ceil(estimateExtractBytes(frameCount, width, height) / BYTES_PER_MB);
  const capMb = Math.round(maxBytes / BYTES_PER_MB);
  return (
    `This video import needs about ${neededMb} MB (${frameCount} frames at ${width}x${height}), ` +
    `over the ${capMb} MB limit. Lower the scale or frame rate, or trim a shorter range.`
  );
}

/**
 * Settles with `promise`, unless `signal` aborts first (AbortError) or it takes
 * longer than `timeoutMs` (Error with `message`). The original promise keeps a
 * handler attached, so its later rejection is never reported as unhandled.
 */
export function guardAsync(promise, { signal = null, timeoutMs = 0, message = 'Operation timed out.' } = {}) {
  return new Promise((resolve, reject) => {
    let timer = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(createAbortError());
    };

    Promise.resolve(promise).then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (err) => {
        cleanup();
        reject(err);
      }
    );

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        cleanup();
        reject(new Error(message));
      }, timeoutMs);
    }
  });
}

/**
 * Resolves the time range and sampling rate of an extraction. A container
 * without a usable duration (e.g. MediaRecorder WebM) falls back to the
 * requested end time instead of silently clamping the range to one second.
 */
export function resolveExtractRange({
  containerDuration,
  startTime = 0,
  endTime = null,
  fps = 20,
  maxFrames = Infinity,
} = {}) {
  const knownDuration = Number.isFinite(containerDuration) && containerDuration > 0;
  const requestedEnd = endTime != null ? Number(endTime) : NaN;
  const hasRequestedEnd = Number.isFinite(requestedEnd) && requestedEnd > 0;
  if (!knownDuration && !hasRequestedEnd) {
    throw new Error('Could not determine the video duration.');
  }

  const totalDuration = knownDuration ? containerDuration : requestedEnd;
  const startSec = Math.max(0, Math.min(Math.max(0, totalDuration - 0.05), Number(startTime) || 0));
  const endSec = Math.max(
    startSec + 0.05,
    Math.min(totalDuration, hasRequestedEnd ? requestedEnd : totalDuration)
  );
  const rangeDuration = endSec - startSec;

  let effectiveFps = Math.max(1, Math.min(120, Number(fps) || 20));
  let estimatedCount = Math.ceil(rangeDuration * effectiveFps);

  if (Number.isFinite(maxFrames) && maxFrames > 0 && estimatedCount > maxFrames) {
    effectiveFps = maxFrames / rangeDuration;
    estimatedCount = maxFrames;
  }

  // The demuxer applies the end bound in decode order, which drops the last frames of
  // the range on streams with B-frames. Read past the end and stop on presentation time.
  const readEndSec = knownDuration ? Math.min(totalDuration, endSec + 1) : endSec + 1;

  return { startSec, endSec, readEndSec, rangeDuration, effectiveFps, estimatedCount };
}

/**
 * High-speed video frame extraction using WebCodecs VideoDecoder + WebDemuxer (WASM).
 * Achieves hardware-accelerated decoding at 150-300+ FPS directly on the GPU.
 *
 * Pass `signal` (AbortSignal) to cancel: the promise rejects with an AbortError
 * and the decoder and demuxer worker are released.
 */
export async function extractFramesWithWebCodecs(
  fileOrBlob,
  {
    startTime = 0,
    endTime = null,
    scale = 1,
    fps = 20,
    maxFrames = Infinity,
    maxBytes = MAX_EXTRACT_BYTES,
    crop = null,
    onProgress = null,
    signal = null,
  } = {}
) {
  if (!isWebCodecsSupported()) {
    throw new Error('Your browser does not support VideoDecoder');
  }
  if (signal?.aborted) throw createAbortError();

  // Point to local public WASM file served by the application
  const wasmFilePath = `${window.location.origin}/wasm/web-demuxer.wasm`;
  const demuxer = new WebDemuxer({ wasmFilePath });
  let decoder = null;
  let reader = null;
  let decoderError = null;

  const step = (promise, message, timeoutMs = STALL_TIMEOUT_MS) =>
    guardAsync(promise, { signal, timeoutMs, message });

  try {
    await step(demuxer.load(fileOrBlob), 'Timed out loading the video demuxer.', LOAD_TIMEOUT_MS);

    const mediaInfo = await step(demuxer.getMediaInfo(), 'Timed out reading the video container.');
    const videoStream = mediaInfo?.streams?.find((s) => s.codec_type_string === 'video');
    const fallbackWidth = videoStream?.width || 640;
    const fallbackHeight = videoStream?.height || 480;
    const containerDuration = Number.isFinite(mediaInfo?.duration) && mediaInfo.duration > 0
      ? mediaInfo.duration
      : videoStream?.duration;

    let decoderConfig = await step(
      demuxer.getDecoderConfig('video'),
      'Timed out reading the video decoder configuration.'
    );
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
      let check = null;
      try {
        check = await VideoDecoder.isConfigSupported(cleanConfig);
      } catch {
        check = null;
      }
      if (!check?.supported) {
        throw new Error(`Video codec "${decoderConfig.codec}" is not supported by your browser.`);
      }
      decoderConfig = cleanConfig;
    }

    const {
      startSec,
      endSec,
      readEndSec,
      rangeDuration,
      effectiveFps,
      estimatedCount,
    } = resolveExtractRange({ containerDuration, startTime, endTime, fps, maxFrames });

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

      // The real output size is only known now: refuse before filling memory.
      if (estimateExtractBytes(estimatedCount, targetWidth, targetHeight) > maxBytes) {
        throw new Error(memoryCapMessage(estimatedCount, targetWidth, targetHeight, maxBytes));
      }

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

    let wakeBackpressure = null;
    let rangeDone = false;

    decoder = new VideoDecoder({
      output: (videoFrame) => {
        try {
          // Failed or cancelled: drain the queue without doing any more work
          if (decoderError || signal?.aborted) return;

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
            if (estimateExtractBytes(frames.length + 1, targetWidth, targetHeight) > maxBytes) {
              throw new Error(memoryCapMessage(frames.length + 1, targetWidth, targetHeight, maxBytes));
            }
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

    const stream = demuxer.read('video', startSec, readEndSec);
    reader = stream.getReader();

    while (true) {
      if (decoderError) throw decoderError;
      if (signal?.aborted) throw createAbortError();

      // Natural backpressure: wait if decoder queue has more than 30 frames pending
      if (decoder.decodeQueueSize > 30) {
        await step(
          new Promise((resolve) => {
            wakeBackpressure = () => {
              wakeBackpressure = null;
              decoder.ondequeue = null;
              resolve();
            };
            decoder.ondequeue = wakeBackpressure;
          }),
          'The video decoder stopped responding.'
        );
        if (decoderError) throw decoderError;
      }

      const { done, value: chunk } = await step(reader.read(), 'Timed out reading video data.');
      if (done) break;
      if (chunk) {
        decoder.decode(chunk);
      }
      if (frames.length >= maxFrames || rangeDone) {
        break;
      }
    }

    await step(decoder.flush(), 'The video decoder stopped responding.');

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
  } catch (err) {
    // An abort wins over whatever the torn-down pipeline reported; otherwise
    // prefer the decoder's own error to a follow-up InvalidStateError.
    if (signal?.aborted) throw createAbortError();
    throw decoderError || err;
  } finally {
    if (reader) {
      reader.cancel().catch(() => {});
    }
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
