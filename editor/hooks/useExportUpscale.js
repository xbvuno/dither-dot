import { useCallback, useEffect, useSyncExternalStore } from 'react';
import useImageStore from '../stores/media/imageStore';
import useGifStore from '../stores/media/gifStore';
import useExportStore from '../stores/ui/exportStore';
import { getOutputSize, subscribeOutputSize } from '../utils/canvasRegistry';
import { getMaxUpscale, normalizeUpscale } from '../utils/exportGif';

/**
 * The export upscale control as ExportPage drives it: the slider max follows
 * what the current output allows, the shown value is the one the export will
 * use, and writes are clamped to that max.
 */
export default function useExportUpscale() {
  const upscale = useImageStore((s) => s.exportUpscale);
  const setUpscale = useImageStore((s) => s.setExportUpscale);
  const frameCount = useGifStore((s) => s.frames.length);
  const { width, height } = useSyncExternalStore(subscribeOutputSize, getOutputSize);

  const isGifSource = frameCount > 1;
  const livePreview = useExportStore((s) => s.livePreview);
  const isLivePreviewActive = !isGifSource && livePreview;
  const hasOutput = width > 0 && height > 0;
  const maxUpscale = Math.max(1, getMaxUpscale(width, height, isGifSource ? frameCount : 1));
  const value = isLivePreviewActive ? 1 : Math.min(normalizeUpscale(upscale), maxUpscale);

  // Keep the stored upscale inside what this output allows (as ExportPage does).
  useEffect(() => {
    if (!isLivePreviewActive && hasOutput && upscale > maxUpscale) setUpscale(maxUpscale);
  }, [isLivePreviewActive, hasOutput, upscale, maxUpscale, setUpscale]);

  const onChange = useCallback((next) => {
    const num = Number(next);
    if (!Number.isFinite(num)) return;
    setUpscale(Math.min(normalizeUpscale(num), maxUpscale));
  }, [maxUpscale, setUpscale]);

  return {
    value,
    max: maxUpscale,
    onChange,
    disabled: isLivePreviewActive,
    isLivePreviewActive,
    isGifSource,
    hasOutput,
    outputWidth: width,
    outputHeight: height,
  };
}
