import { describe, it, expect, vi } from 'vitest';

vi.mock('web-demuxer', () => ({ WebDemuxer: class {} }));
vi.mock('../stores/media/gifStore', () => ({
  createInstanceId: () => 'id',
  createOriginId: () => 'origin',
}));

const { normalizeVideoDuration, snapFps } = await import('./videoDecodeUtils');

describe('normalizeVideoDuration', () => {
  it('keeps finite positive durations', () => {
    expect(normalizeVideoDuration(12.5)).toBe(12.5);
  });

  it('replaces NaN, Infinity, zero and negatives with 1 second', () => {
    for (const bad of [NaN, Infinity, -Infinity, 0, -2, undefined, null, 'x']) {
      expect(normalizeVideoDuration(bad)).toBe(1);
    }
  });
});

describe('snapFps', () => {
  it('falls back to 24 for unusable values', () => {
    for (const bad of [0, -5, NaN, Infinity, undefined]) {
      expect(snapFps(bad)).toBe(24);
    }
  });

  it('snaps to the nearest broadcast rate', () => {
    expect(snapFps(29.969)).toBe(29.97);
    expect(snapFps(24.001)).toBe(24);
  });
});
