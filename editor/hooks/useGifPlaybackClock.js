import { useEffect } from 'react';
import useGifStore, { isFrameRendered } from '../stores/media/gifStore';

/**
 * The one GIF playback clock. Mount it once (EditorPage): it advances
 * currentFrameIndex after each frame's delay, but only once the current frame
 * has rendered, so slow renders slow playback down instead of skipping frames.
 * It stays still while an export is reading the frames.
 */
export default function useGifPlaybackClock() {
  const playing = useGifStore((s) => s.playing);
  const exporting = useGifStore((s) => s.exporting);
  const frameCount = useGifStore((s) => s.frames.length);
  const currentFrameIndex = useGifStore((s) => s.currentFrameIndex);
  const currentDelay = useGifStore((s) => s.frames[s.currentFrameIndex]?.delay);
  const isCurrentFrameDone = useGifStore((s) => isFrameRendered(s, s.currentFrameIndex));

  useEffect(() => {
    if (!playing || exporting || frameCount <= 1 || !isCurrentFrameDone) return undefined;

    const delay = Math.max(20, Number(currentDelay) || 100);
    const timer = window.setTimeout(() => {
      const state = useGifStore.getState();
      // Re-check: frames or playback may have changed while waiting.
      if (!state.playing || state.exporting || state.frames.length <= 1) return;
      if (state.currentFrameIndex !== currentFrameIndex) return;
      state.setCurrentFrameIndex((currentFrameIndex + 1) % state.frames.length);
    }, delay);

    return () => window.clearTimeout(timer);
  }, [playing, exporting, frameCount, currentFrameIndex, currentDelay, isCurrentFrameDone]);
}
