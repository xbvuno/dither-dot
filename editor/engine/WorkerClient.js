export const DITHER_WORKER_TIMEOUT_MS = 10000;
export const WORKER_RESTART_WINDOW_MS = 15000;
export const WORKER_MAX_RESTARTS = 3;
export const IDLE_JOB_TIMEOUT_MS = 30000;

/**
 * Owns the dither worker and the record of every job posted to it.
 *
 * It does not import any store: everything it needs from the rest of the
 * engine comes through the narrow `host` callbacks below, which keeps the job
 * bookkeeping and the restart circuit breaker testable with a fake worker.
 *
 * host = {
 *   log, warn, error,            // engine logger
 *   createWorker(),              // returns a new Worker
 *   isDebugEnabled(),
 *   isDisposed(),
 *   getGifState(),               // useGifStore.getState()
 *   getIdleGeneration(),         // FrameScheduler.idleGeneration
 *   setProcessingDelta(delta),   // render spinner bookkeeping
 *   scheduleIdleFrameRender(),
 *   handleMessage(data),         // applies a worker result
 *   onMessageFailed(jobId),      // handleMessage threw for this job
 *   onWorkerLost(),              // every job of the worker was just released
 *   onRestartLimitReached(),     // circuit breaker open: worker not restarted
 *   onWorkerRestarted(),         // a fresh worker replaced the failed one
 * }
 */
export class WorkerClient {
  constructor(host) {
    this.host = host;

    this.worker = null;
    this.latestRequestId = 0;
    this.latestForegroundRequestId = 0;

    // Single source of truth for every job posted to the dither worker.
    // See createJob / settleJob / releaseJob / releaseAllJobs.
    this.jobs = new Map();
    this.workerRestartTimes = [];
  }

  /** Creates a worker, wires its handlers and forwards the logging preference. */
  startWorker() {
    this.worker = this.host.createWorker();
    this.bindWorkerHandlers(this.worker);
    this.worker.postMessage({ type: 'setLogging', enabled: this.host.isDebugEnabled() });
    return this.worker;
  }

  // ---------------------------------------------------------------------------
  // Job bookkeeping
  //
  // Every message posted to the dither worker gets exactly one record here.
  // Foreground jobs hold one unit of `activeJobs` (the render spinner) until
  // they are settled; the unit is released exactly once, whatever path the job
  // takes (result, worker error, timeout, worker restart, re-init).
  // ---------------------------------------------------------------------------

  createJob(kind, { worker, frameIndex = -1, refreshPalette = false, ditherEnabled = false, skipStats = false } = {}) {
    const id = ++this.latestRequestId;
    const gifState = this.host.getGifState();
    const originId = frameIndex >= 0 ? (gifState.frames?.[frameIndex]?.originId ?? null) : null;
    const job = {
      id,
      kind,
      worker,
      frameIndex,
      originId,
      generation: this.host.getIdleGeneration(),
      refreshPalette,
      ditherEnabled,
      skipStats,
      startTime: performance.now(),
      timeoutId: null,
      counted: false,
      settled: false,
    };

    if (kind === 'foreground') {
      // Drop settled jobs that are only waiting for stats: the worker discards
      // stats of a job as soon as a newer one arrives, so they would never come.
      for (const [jobId, other] of this.jobs) {
        if (other.settled) this.jobs.delete(jobId);
      }
      this.latestForegroundRequestId = id;
      job.counted = true;
      this.host.setProcessingDelta(1);
      job.timeoutId = window.setTimeout(() => {
        if (this.host.isDisposed() || this.jobs.get(id) !== job || job.settled) return;
        if (this.worker !== job.worker) {
          this.releaseJob(id, { revertFrame: true });
          return;
        }
        this.host.error('Worker', 'dither worker timeout on job %d after %dms', id, DITHER_WORKER_TIMEOUT_MS);
        this.recoverFromWorkerFailure('timeout', new Error('Timed out waiting dither worker response'));
      }, DITHER_WORKER_TIMEOUT_MS);
    } else {
      // Background jobs never restart the worker; if their answer never comes,
      // just give the frame back to the idle scheduler.
      job.timeoutId = window.setTimeout(() => {
        if (this.jobs.get(id) !== job) return;
        this.host.warn('Worker', 'idle job %d got no answer, returning frame to pending', id);
        this.releaseJob(id, { revertFrame: true });
        this.host.scheduleIdleFrameRender();
      }, IDLE_JOB_TIMEOUT_MS);
    }

    this.jobs.set(id, job);
    if (originId) {
      gifState.markFrameRendering(originId);
    }
    return job;
  }

  /** Releases the spinner unit and timeout of a job but keeps the record (stats may follow). */
  settleJob(job) {
    if (!job || job.settled) return;
    job.settled = true;
    if (job.timeoutId !== null) {
      window.clearTimeout(job.timeoutId);
      job.timeoutId = null;
    }
    if (job.counted) {
      job.counted = false;
      this.host.setProcessingDelta(-1);
    }
  }

  /** Settles and forgets a job. With revertFrame, a frame left in 'rendering' goes back to 'pending'. */
  releaseJob(jobId, { revertFrame = false } = {}) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    this.settleJob(job);
    this.jobs.delete(jobId);
    if (revertFrame && job.originId) {
      this.host.getGifState().markFramePendingIfRendering?.(job.originId);
    }
    return job;
  }

  releaseAllJobs({ revertFrames = true } = {}) {
    for (const jobId of Array.from(this.jobs.keys())) {
      this.releaseJob(jobId, { revertFrame: revertFrames });
    }
  }

  /** Resolves the current timeline index of the frame a job was rendering, or -1 if it is gone. */
  resolveJobFrameIndex(job) {
    if (!job || job.frameIndex < 0) return -1;
    const frames = this.host.getGifState().frames || [];
    if (job.originId) {
      if (frames[job.frameIndex]?.originId === job.originId) return job.frameIndex;
      return frames.findIndex((frame) => frame.originId === job.originId);
    }
    return job.frameIndex < frames.length ? job.frameIndex : -1;
  }

  /**
   * The worker crashed, timed out or sent an undecodable message. Every job in
   * flight on it is lost, so release them all, then restart the worker with a
   * small circuit breaker so a worker that cannot even load does not spin.
   */
  recoverFromWorkerFailure(reason, error = null) {
    const errorMessage = error?.message || String(error || reason || 'Unknown worker failure');
    this.host.error('Worker', 'dither worker failed (%s): %s', reason, errorMessage);

    this.releaseAllJobs({ revertFrames: true });
    this.host.onWorkerLost();

    try {
      this.worker?.terminate();
    } catch {
      // Worker may already be terminated
    }
    this.worker = null;

    if (this.host.isDisposed()) return;

    const now = performance.now();
    this.workerRestartTimes = this.workerRestartTimes.filter((t) => now - t < WORKER_RESTART_WINDOW_MS);
    this.workerRestartTimes.push(now);
    if (this.workerRestartTimes.length > WORKER_MAX_RESTARTS) {
      this.host.onRestartLimitReached();
      return;
    }

    this.startWorker();
    this.host.onWorkerRestarted();

    this.host.warn('Worker', 'restarted dither worker after %s', reason);
  }

  bindWorkerHandlers(targetWorker) {
    targetWorker.onmessage = (event) => {
      if (targetWorker !== this.worker) {
        this.host.warn('Worker', 'Worker message received from an inactive worker. Ignored.');
        return;
      }
      const jobId = event.data?.jobId;
      try {
        this.host.handleMessage(event.data);
      } catch (err) {
        // Never let one bad message leave the spinner on: release the job and move on.
        this.host.error('Worker', 'Failed to handle worker message for job %d: %o', jobId, err);
        this.releaseJob(jobId, { revertFrame: true });
        this.host.onMessageFailed(jobId);
      }
    };

    targetWorker.onerror = (event) => {
      if (targetWorker !== this.worker) return;
      event?.preventDefault?.();
      this.recoverFromWorkerFailure('error', event?.error || new Error(event?.message || 'Worker runtime error'));
    };

    targetWorker.onmessageerror = (event) => {
      if (targetWorker !== this.worker) return;
      this.recoverFromWorkerFailure('messageerror', event?.data || new Error('Worker message deserialization failed'));
    };
  }
}
