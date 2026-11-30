import { describe, it, expect } from 'vitest';
import { findNextPendingFrame } from './FrameScheduler';

function gifState(statuses, currentFrameIndex = 0) {
  const frames = statuses.map((_, index) => ({ originId: `o${index}` }));
  const renderStatus = {};
  statuses.forEach((status, index) => {
    if (status !== 'pending') renderStatus[`o${index}`] = status;
  });
  return { frames, renderStatus, currentFrameIndex };
}

describe('findNextPendingFrame', () => {
  it('starts from the visible frame', () => {
    expect(findNextPendingFrame(gifState(['pending', 'pending', 'pending'], 1))).toBe(1);
  });

  it('skips rendering and done frames and wraps around', () => {
    expect(findNextPendingFrame(gifState(['pending', 'done', 'rendering'], 1))).toBe(0);
  });

  it('prefers the priority (export) frame over the visible one', () => {
    expect(findNextPendingFrame(gifState(['pending', 'pending', 'pending', 'pending'], 0), 2)).toBe(2);
    expect(findNextPendingFrame(gifState(['pending', 'pending', 'done', 'pending'], 0), 2)).toBe(3);
  });

  it('ignores a non-integer priority', () => {
    expect(findNextPendingFrame(gifState(['pending', 'pending'], 1), null)).toBe(1);
    expect(findNextPendingFrame(gifState(['pending', 'pending'], 1), 0.5)).toBe(1);
  });

  it('clamps an out-of-range start index', () => {
    expect(findNextPendingFrame(gifState(['pending', 'done', 'pending'], 9))).toBe(2);
    expect(findNextPendingFrame(gifState(['done', 'pending', 'pending'], 0), -4)).toBe(1);
  });

  it('returns -1 when nothing is pending', () => {
    expect(findNextPendingFrame(gifState(['done', 'rendering', 'done'], 0))).toBe(-1);
  });

  it('treats duplicates of a rendered origin as rendered', () => {
    const state = {
      frames: [{ originId: 'a' }, { originId: 'a' }, { originId: 'b' }],
      renderStatus: { a: 'done' },
      currentFrameIndex: 0,
    };
    expect(findNextPendingFrame(state)).toBe(2);
  });
});
