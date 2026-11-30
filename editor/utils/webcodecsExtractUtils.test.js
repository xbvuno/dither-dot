import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('web-demuxer', () => ({ WebDemuxer: class {} }));
vi.mock('../stores/media/gifStore', () => ({
  createInstanceId: () => 'id',
  createOriginId: () => 'origin',
}));

const {
  MAX_EXTRACT_BYTES,
  estimateExtractBytes,
  memoryCapMessage,
  guardAsync,
  resolveExtractRange,
  isAbortError,
} = await import('./webcodecsExtractUtils');

describe('resolveExtractRange', () => {
  it('clamps the requested range into the container duration', () => {
    const r = resolveExtractRange({ containerDuration: 10, startTime: -3, endTime: 99, fps: 10 });
    expect(r.startSec).toBe(0);
    expect(r.endSec).toBe(10);
    expect(r.readEndSec).toBe(10);
    expect(r.estimatedCount).toBe(100);
  });

  it('never produces an inverted or empty range', () => {
    const r = resolveExtractRange({ containerDuration: 10, startTime: 8, endTime: 2, fps: 10 });
    expect(r.endSec).toBeGreaterThan(r.startSec);
    expect(r.rangeDuration).toBeCloseTo(0.05);
    const atEnd = resolveExtractRange({ containerDuration: 10, startTime: 50, endTime: 60 });
    expect(atEnd.startSec).toBeLessThan(10);
    expect(atEnd.endSec).toBeGreaterThan(atEnd.startSec);
  });

  it('falls back to the requested end when the container has no duration', () => {
    for (const containerDuration of [undefined, NaN, Infinity, 0, -1]) {
      const r = resolveExtractRange({ containerDuration, startTime: 2, endTime: 30, fps: 10 });
      expect(r.endSec).toBe(30);
      expect(r.readEndSec).toBe(31);
      expect(r.estimatedCount).toBe(280);
    }
  });

  it('throws when no duration can be determined', () => {
    expect(() => resolveExtractRange({ containerDuration: NaN, endTime: null })).toThrow(/duration/);
    expect(() => resolveExtractRange({ containerDuration: Infinity, endTime: Infinity })).toThrow(/duration/);
  });

  it('sanitizes NaN and out-of-range fps', () => {
    expect(resolveExtractRange({ containerDuration: 2, fps: NaN }).effectiveFps).toBe(20);
    expect(resolveExtractRange({ containerDuration: 2, fps: 1000 }).effectiveFps).toBe(120);
    expect(resolveExtractRange({ containerDuration: 2, fps: 0.1 }).effectiveFps).toBe(1);
  });

  it('lowers the sampling rate to honor maxFrames', () => {
    const r = resolveExtractRange({ containerDuration: 10, fps: 30, maxFrames: 50 });
    expect(r.estimatedCount).toBe(50);
    expect(r.effectiveFps).toBe(5);
  });
});

describe('memory estimate', () => {
  it('counts raw RGBA bytes and tolerates bad input', () => {
    expect(estimateExtractBytes(10, 100, 50)).toBe(10 * 100 * 50 * 4);
    expect(estimateExtractBytes(NaN, NaN, NaN)).toBe(0);
  });

  it('flags full-HD imports with thousands of frames as over the cap', () => {
    expect(estimateExtractBytes(3000, 1920, 1080)).toBeGreaterThan(MAX_EXTRACT_BYTES);
    expect(estimateExtractBytes(300, 640, 360)).toBeLessThan(MAX_EXTRACT_BYTES);
    expect(memoryCapMessage(3000, 1920, 1080)).toMatch(/3000 frames at 1920x1080/);
  });
});

describe('guardAsync', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves and rejects with the wrapped promise', async () => {
    await expect(guardAsync(Promise.resolve(5), { timeoutMs: 1000 })).resolves.toBe(5);
    await expect(guardAsync(Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  });

  it('rejects with the message when the promise stalls', async () => {
    vi.useFakeTimers();
    const pending = guardAsync(new Promise(() => {}), { timeoutMs: 100, message: 'stalled' });
    const assertion = expect(pending).rejects.toThrow('stalled');
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
  });

  it('rejects with an AbortError when the signal aborts', async () => {
    const controller = new AbortController();
    const pending = guardAsync(new Promise(() => {}), { signal: controller.signal });
    controller.abort();
    await pending.then(
      () => expect.unreachable(),
      (err) => expect(isAbortError(err)).toBe(true)
    );
  });

  it('rejects immediately on an already aborted signal without leaking the inner rejection', async () => {
    const controller = new AbortController();
    controller.abort();
    let rejectInner;
    const inner = new Promise((_, reject) => {
      rejectInner = reject;
    });
    const err = await guardAsync(inner, { signal: controller.signal }).catch((e) => e);
    expect(isAbortError(err)).toBe(true);
    rejectInner(new Error('late'));
  });
});
