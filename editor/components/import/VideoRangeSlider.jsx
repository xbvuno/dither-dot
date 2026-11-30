import { useRef, useCallback, useEffect } from 'react';
import './styles/VideoRangeSlider.css';

const MIN_SPAN = 0.05; // 50ms min span

export default function VideoRangeSlider({
  duration = 1,
  startTime = 0,
  endTime = 1,
  currentTime = 0,
  onChange,
  onSeek,
  disabled = false,
}) {
  const trackRef = useRef(null);
  const dragInfoRef = useRef(null);
  // Removes the window listeners of the drag in progress (if any).
  const detachDragRef = useRef(null);

  useEffect(() => () => detachDragRef.current?.(), []);

  // Number() first: Math.max(0.1, NaN) is NaN and would poison every position.
  const safeDuration = Math.max(0.1, Number(duration) || 0);
  const safeStart = Math.max(0, Math.min(safeDuration - MIN_SPAN, Number(startTime) || 0));
  const safeEnd = Math.max(safeStart + MIN_SPAN, Math.min(safeDuration, Number(endTime) || safeDuration));
  const safeCurrent = Math.max(0, Math.min(safeDuration, Number(currentTime) || 0));

  const startPct = (safeStart / safeDuration) * 100;
  const endPct = (safeEnd / safeDuration) * 100;

  // Clamped progress of playhead strictly within [safeStart, safeEnd]
  const rangeSpan = Math.max(0.001, safeEnd - safeStart);
  const playheadProgress = Math.max(0, Math.min(1, (safeCurrent - safeStart) / rangeSpan));

  const getTimeFromPointer = useCallback((clientX) => {
    if (!trackRef.current) return 0;
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  }, [safeDuration]);

  const handlePointerDown = useCallback((e, type) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    dragInfoRef.current = {
      type,
      startX: e.clientX,
      initialStart: safeStart,
      initialEnd: safeEnd,
      pointerId: e.pointerId,
    };

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }

    const onPointerMove = (moveEvt) => {
      if (!dragInfoRef.current || dragInfoRef.current.pointerId !== moveEvt.pointerId) return;
      const { type: dragType, startX, initialStart, initialEnd } = dragInfoRef.current;
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;

      const deltaSec = ((moveEvt.clientX - startX) / rect.width) * safeDuration;

      if (dragType === 'start') {
        const nextStart = Math.max(0, Math.min(safeEnd - MIN_SPAN, initialStart + deltaSec));
        onChange?.({ startTime: Number(nextStart.toFixed(3)), endTime: safeEnd });
      } else if (dragType === 'end') {
        const nextEnd = Math.max(safeStart + MIN_SPAN, Math.min(safeDuration, initialEnd + deltaSec));
        onChange?.({ startTime: safeStart, endTime: Number(nextEnd.toFixed(3)) });
      } else if (dragType === 'range') {
        const span = initialEnd - initialStart;
        let nextStart = initialStart + deltaSec;
        let nextEnd = initialEnd + deltaSec;

        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = Math.min(safeDuration, span);
        } else if (nextEnd > safeDuration) {
          nextEnd = safeDuration;
          nextStart = Math.max(0, safeDuration - span);
        }

        onChange?.({
          startTime: Number(nextStart.toFixed(3)),
          endTime: Number(nextEnd.toFixed(3)),
        });
      }
    };

    const onPointerUp = (upEvt) => {
      if (!dragInfoRef.current || dragInfoRef.current.pointerId !== upEvt.pointerId) return;
      try {
        upEvt.currentTarget?.releasePointerCapture?.(upEvt.pointerId);
      } catch {
        // ignore
      }
      dragInfoRef.current = null;
      detach();
    };

    const detach = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      if (detachDragRef.current === detach) detachDragRef.current = null;
    };

    detachDragRef.current?.();
    detachDragRef.current = detach;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }, [disabled, safeDuration, safeEnd, safeStart, onChange]);

  const handleWindowPointerDown = useCallback((e) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }

    const startX = e.clientX;
    const initialStart = safeStart;
    const initialEnd = safeEnd;
    let hasDragged = false;

    const onPointerMove = (moveEvt) => {
      const dist = Math.abs(moveEvt.clientX - startX);
      if (!hasDragged && dist <= 4) return;
      hasDragged = true;

      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;

      const deltaSec = ((moveEvt.clientX - startX) / rect.width) * safeDuration;
      const span = initialEnd - initialStart;
      let nextStart = initialStart + deltaSec;
      let nextEnd = initialEnd + deltaSec;

      if (nextStart < 0) {
        nextStart = 0;
        nextEnd = Math.min(safeDuration, span);
      } else if (nextEnd > safeDuration) {
        nextEnd = safeDuration;
        nextStart = Math.max(0, safeDuration - span);
      }

      onChange?.({
        startTime: Number(nextStart.toFixed(3)),
        endTime: Number(nextEnd.toFixed(3)),
      });
    };

    const onPointerUp = (upEvt) => {
      try {
        upEvt.currentTarget?.releasePointerCapture?.(upEvt.pointerId);
      } catch {
        // ignore
      }
      detach();

      if (!hasDragged) {
        // Click without drag: seek playhead and video
        const rawTime = getTimeFromPointer(upEvt.clientX);
        const clampedTime = Math.max(safeStart, Math.min(safeEnd, rawTime));
        onSeek?.(Number(clampedTime.toFixed(3)));
      }
    };

    const detach = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      if (detachDragRef.current === detach) detachDragRef.current = null;
    };

    detachDragRef.current?.();
    detachDragRef.current = detach;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }, [disabled, getTimeFromPointer, onChange, onSeek, safeDuration, safeEnd, safeStart]);

  const handleTrackPointerDown = (e) => {
    if (disabled || e.button !== 0) return;
    const clickedTime = getTimeFromPointer(e.clientX);
    const span = safeEnd - safeStart;

    let nextStart = clickedTime - span / 2;
    let nextEnd = clickedTime + span / 2;

    if (nextStart < 0) {
      nextStart = 0;
      nextEnd = Math.min(safeDuration, span);
    } else if (nextEnd > safeDuration) {
      nextEnd = safeDuration;
      nextStart = Math.max(0, safeDuration - span);
    }

    const newStart = Number(nextStart.toFixed(3));
    const newEnd = Number(nextEnd.toFixed(3));
    onChange?.({ startTime: newStart, endTime: newEnd });
    onSeek?.(Number(Math.max(newStart, Math.min(newEnd, clickedTime)).toFixed(3)));
  };

  return (
    <div
      className={`video-range-slider-wrap${disabled ? ' disabled' : ''}`}
      onPointerDown={handleTrackPointerDown}
    >
      <div
        className="video-range-track"
        ref={trackRef}
      >
        {/* Background Ticks */}
        <div className="video-range-ticks" aria-hidden="true">
          {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((t) => (
            <div key={t} className="video-range-tick" style={{ left: `${t}%` }} />
          ))}
        </div>

        {/* Selection Rectangle (Connected handles + window) */}
        <div
          className="video-range-box"
          style={{
            left: `${startPct}%`,
            width: `${Math.max(0, endPct - startPct)}%`,
          }}
        >
          {/* Left Handle Cap */}
          <div
            className="video-range-handle video-range-handle--left"
            tabIndex={disabled ? -1 : 0}
            role="slider"
            aria-label="Start time"
            aria-valuemin={0}
            aria-valuemax={safeEnd - MIN_SPAN}
            aria-valuenow={Number(safeStart.toFixed(2))}
            onPointerDown={(e) => handlePointerDown(e, 'start')}
            onKeyDown={(e) => {
              if (disabled) return;
              const step = e.shiftKey ? 0.5 : 0.1;
              if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                const next = Math.max(0, safeStart - step);
                onChange?.({ startTime: Number(next.toFixed(2)), endTime: safeEnd });
              } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = Math.min(safeEnd - MIN_SPAN, safeStart + step);
                onChange?.({ startTime: Number(next.toFixed(2)), endTime: safeEnd });
              }
            }}
          >
            <div className="video-range-handle-slit" />
          </div>

          {/* Draggable Middle Window with Playhead inside */}
          <div
            className="video-range-window"
            onPointerDown={handleWindowPointerDown}
            title="Click or drag to seek video"
          >
            <div
              className="video-range-playhead"
              style={{ left: `${playheadProgress * 100}%` }}
              aria-hidden="true"
            />
          </div>

          {/* Right Handle Cap */}
          <div
            className="video-range-handle video-range-handle--right"
            tabIndex={disabled ? -1 : 0}
            role="slider"
            aria-label="End time"
            aria-valuemin={safeStart + MIN_SPAN}
            aria-valuemax={safeDuration}
            aria-valuenow={Number(safeEnd.toFixed(2))}
            onPointerDown={(e) => handlePointerDown(e, 'end')}
            onKeyDown={(e) => {
              if (disabled) return;
              const step = e.shiftKey ? 0.5 : 0.1;
              if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                const next = Math.max(safeStart + MIN_SPAN, safeEnd - step);
                onChange?.({ startTime: safeStart, endTime: Number(next.toFixed(2)) });
              } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = Math.min(safeDuration, safeEnd + step);
                onChange?.({ startTime: safeStart, endTime: Number(next.toFixed(2)) });
              }
            }}
          >
            <div className="video-range-handle-slit" />
          </div>
        </div>
      </div>
    </div>
  );
}
