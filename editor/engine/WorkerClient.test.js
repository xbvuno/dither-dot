import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  WorkerClient,
  DITHER_WORKER_TIMEOUT_MS,
  IDLE_JOB_TIMEOUT_MS,
  WORKER_MAX_RESTARTS,
  WORKER_RESTART_WINDOW_MS,
} from './WorkerClient';

class FakeWorker {
  constructor() {
    this.messages = [];
    this.terminated = false;
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
  }

  postMessage(message) {
    this.messages.push(message);
  }

  terminate() {
    this.terminated = true;
  }
}

function createGifState(frames = []) {
  const state = {
    frames,
    status: {},
    markFrameRendering: vi.fn((originId) => { state.status[originId] = 'rendering'; }),
    markFramePendingIfRendering: vi.fn((originId) => {
      if (state.status[originId] === 'rendering') delete state.status[originId];
    }),
  };
  return state;
}

function createHost(overrides = {}) {
  const host = {
    disposed: false,
    spinner: 0,
    gifState: createGifState(),
    idleGeneration: 0,
    workers: [],
    log: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    createWorker: vi.fn(() => {
      const worker = new FakeWorker();
      host.workers.push(worker);
      return worker;
    }),
    isDebugEnabled: () => false,
    isDisposed: () => host.disposed,
    getGifState: () => host.gifState,
    getIdleGeneration: () => host.idleGeneration,
    setProcessingDelta: vi.fn((delta) => { host.spinner += delta; }),
    scheduleIdleFrameRender: vi.fn(),
    handleMessage: vi.fn(),
    onMessageFailed: vi.fn(),
    onWorkerLost: vi.fn(),
    onRestartLimitReached: vi.fn(),
    onWorkerRestarted: vi.fn(),
    ...overrides,
  };
  return host;
}

describe('WorkerClient', () => {
  let host;
  let client;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    host = createHost();
    client = new WorkerClient(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('starts a worker with handlers and the logging preference', () => {
    const worker = client.startWorker();
    expect(client.worker).toBe(worker);
    expect(worker.messages).toEqual([{ type: 'setLogging', enabled: false }]);
    expect(typeof worker.onmessage).toBe('function');
    expect(typeof worker.onerror).toBe('function');
    expect(typeof worker.onmessageerror).toBe('function');
  });

  describe('job bookkeeping', () => {
    it('counts a foreground job on the spinner exactly once', () => {
      const worker = client.startWorker();
      const job = client.createJob('foreground', { worker });
      expect(host.spinner).toBe(1);
      expect(client.latestForegroundRequestId).toBe(job.id);

      client.settleJob(job);
      client.settleJob(job);
      expect(host.spinner).toBe(0);
      // Settled but kept: stats may still follow.
      expect(client.jobs.get(job.id)).toBe(job);

      client.releaseJob(job.id);
      expect(host.spinner).toBe(0);
      expect(client.jobs.size).toBe(0);
      expect(client.releaseJob(job.id)).toBeNull();
    });

    it('does not count idle jobs on the spinner', () => {
      const worker = client.startWorker();
      client.createJob('idle', { worker, frameIndex: 0 });
      expect(host.spinner).toBe(0);
      expect(host.setProcessingDelta).not.toHaveBeenCalled();
    });

    it('records frame origin and idle generation, and marks the frame rendering', () => {
      host.gifState = createGifState([{ originId: 'a' }, { originId: 'b' }]);
      host.idleGeneration = 7;
      const worker = client.startWorker();
      const job = client.createJob('idle', { worker, frameIndex: 1 });
      expect(job.originId).toBe('b');
      expect(job.generation).toBe(7);
      expect(host.gifState.markFrameRendering).toHaveBeenCalledWith('b');
    });

    it('drops settled stats-only jobs when a new foreground job starts', () => {
      const worker = client.startWorker();
      const first = client.createJob('foreground', { worker });
      client.settleJob(first);
      const second = client.createJob('foreground', { worker });
      expect(client.jobs.has(first.id)).toBe(false);
      expect(client.jobs.has(second.id)).toBe(true);
    });

    it('reverts the frame to pending only when asked', () => {
      host.gifState = createGifState([{ originId: 'a' }]);
      const worker = client.startWorker();
      const kept = client.createJob('idle', { worker, frameIndex: 0 });
      client.releaseJob(kept.id);
      expect(host.gifState.markFramePendingIfRendering).not.toHaveBeenCalled();

      const reverted = client.createJob('idle', { worker, frameIndex: 0 });
      client.releaseJob(reverted.id, { revertFrame: true });
      expect(host.gifState.markFramePendingIfRendering).toHaveBeenCalledWith('a');
    });

    it('releaseAllJobs releases every job and the spinner', () => {
      const worker = client.startWorker();
      client.createJob('foreground', { worker });
      client.createJob('idle', { worker });
      client.releaseAllJobs();
      expect(client.jobs.size).toBe(0);
      expect(host.spinner).toBe(0);
    });

    it('resolves the current index of a job frame by origin', () => {
      host.gifState = createGifState([{ originId: 'a' }, { originId: 'b' }]);
      const worker = client.startWorker();
      const job = client.createJob('idle', { worker, frameIndex: 1 });
      expect(client.resolveJobFrameIndex(job)).toBe(1);

      host.gifState.frames = [{ originId: 'b' }];
      expect(client.resolveJobFrameIndex(job)).toBe(0);

      host.gifState.frames = [{ originId: 'c' }];
      expect(client.resolveJobFrameIndex(job)).toBe(-1);

      expect(client.resolveJobFrameIndex({ frameIndex: -1 })).toBe(-1);
      expect(client.resolveJobFrameIndex({ frameIndex: 0, originId: null })).toBe(0);
      expect(client.resolveJobFrameIndex({ frameIndex: 3, originId: null })).toBe(-1);
    });
  });

  describe('timeouts', () => {
    it('restarts the worker when a foreground job of the current worker times out', () => {
      const worker = client.startWorker();
      client.createJob('foreground', { worker });
      vi.advanceTimersByTime(DITHER_WORKER_TIMEOUT_MS);

      expect(worker.terminated).toBe(true);
      expect(client.worker).not.toBe(worker);
      expect(host.workers).toHaveLength(2);
      expect(host.onWorkerLost).toHaveBeenCalledTimes(1);
      expect(host.onWorkerRestarted).toHaveBeenCalledTimes(1);
      expect(host.spinner).toBe(0);
      expect(client.jobs.size).toBe(0);
    });

    it('only releases a timed-out job that belongs to an older worker', () => {
      const oldWorker = client.startWorker();
      const job = client.createJob('foreground', { worker: oldWorker });
      client.startWorker();
      vi.advanceTimersByTime(DITHER_WORKER_TIMEOUT_MS);

      expect(client.jobs.has(job.id)).toBe(false);
      expect(host.spinner).toBe(0);
      expect(host.onWorkerLost).not.toHaveBeenCalled();
      expect(host.workers).toHaveLength(2);
    });

    it('does nothing on timeout once the job is settled or the engine disposed', () => {
      const worker = client.startWorker();
      const job = client.createJob('foreground', { worker });
      client.settleJob(job);
      vi.advanceTimersByTime(DITHER_WORKER_TIMEOUT_MS);
      expect(host.onWorkerLost).not.toHaveBeenCalled();

      client.createJob('foreground', { worker });
      host.disposed = true;
      vi.advanceTimersByTime(DITHER_WORKER_TIMEOUT_MS);
      expect(host.onWorkerLost).not.toHaveBeenCalled();
    });

    it('returns an unanswered idle job to the scheduler without restarting', () => {
      host.gifState = createGifState([{ originId: 'a' }]);
      const worker = client.startWorker();
      client.createJob('idle', { worker, frameIndex: 0 });
      vi.advanceTimersByTime(IDLE_JOB_TIMEOUT_MS);

      expect(client.jobs.size).toBe(0);
      expect(host.gifState.markFramePendingIfRendering).toHaveBeenCalledWith('a');
      expect(host.scheduleIdleFrameRender).toHaveBeenCalledTimes(1);
      expect(host.onWorkerLost).not.toHaveBeenCalled();
      expect(worker.terminated).toBe(false);
    });
  });

  describe('circuit breaker', () => {
    it(`gives up after ${WORKER_MAX_RESTARTS} restarts inside the window`, () => {
      client.startWorker();
      for (let i = 0; i < WORKER_MAX_RESTARTS; i++) {
        client.recoverFromWorkerFailure('error', new Error('boom'));
      }
      expect(host.onWorkerRestarted).toHaveBeenCalledTimes(WORKER_MAX_RESTARTS);
      expect(client.worker).not.toBeNull();

      client.recoverFromWorkerFailure('error', new Error('boom'));
      expect(host.onRestartLimitReached).toHaveBeenCalledTimes(1);
      expect(host.onWorkerRestarted).toHaveBeenCalledTimes(WORKER_MAX_RESTARTS);
      expect(client.worker).toBeNull();
    });

    it('forgets restarts older than the window', () => {
      client.startWorker();
      for (let i = 0; i < WORKER_MAX_RESTARTS; i++) {
        client.recoverFromWorkerFailure('error', new Error('boom'));
      }
      vi.advanceTimersByTime(WORKER_RESTART_WINDOW_MS);
      client.recoverFromWorkerFailure('error', new Error('boom'));
      expect(host.onRestartLimitReached).not.toHaveBeenCalled();
      expect(host.onWorkerRestarted).toHaveBeenCalledTimes(WORKER_MAX_RESTARTS + 1);
    });

    it('does not restart a disposed engine', () => {
      const worker = client.startWorker();
      host.disposed = true;
      client.recoverFromWorkerFailure('error');
      expect(worker.terminated).toBe(true);
      expect(client.worker).toBeNull();
      expect(host.onWorkerLost).toHaveBeenCalledTimes(1);
      expect(host.onWorkerRestarted).not.toHaveBeenCalled();
    });
  });

  describe('worker handlers', () => {
    it('ignores messages and errors from an inactive worker', () => {
      const oldWorker = client.startWorker();
      client.startWorker();
      oldWorker.onmessage({ data: { jobId: 1 } });
      oldWorker.onerror({ message: 'late' });
      expect(host.handleMessage).not.toHaveBeenCalled();
      expect(host.onWorkerLost).not.toHaveBeenCalled();
    });

    it('releases the job when handling its message throws', () => {
      const worker = client.startWorker();
      const job = client.createJob('foreground', { worker });
      host.handleMessage.mockImplementation(() => { throw new Error('bad'); });
      worker.onmessage({ data: { jobId: job.id } });
      expect(client.jobs.size).toBe(0);
      expect(host.spinner).toBe(0);
      expect(host.onMessageFailed).toHaveBeenCalledWith(job.id);
    });

    it('recovers on a worker error of the current worker', () => {
      const worker = client.startWorker();
      const preventDefault = vi.fn();
      worker.onerror({ message: 'crash', preventDefault });
      expect(preventDefault).toHaveBeenCalled();
      expect(worker.terminated).toBe(true);
      expect(host.onWorkerRestarted).toHaveBeenCalledTimes(1);
    });
  });
});
