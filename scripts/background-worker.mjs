import { setTimeout as sleep } from 'node:timers/promises';
import { runNoticeTask } from './notice-delivery.mjs';

function bounded(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError('Invalid worker limit');
  return value;
}

// A fresh poll never resends a payload. The database decides which jobs are eligible.
export function createWorker(options) {
  const {
    runBilling, notices, onEvent,
    batchSize = 20, idleMs = 5000, busyMs = 100, maxBackoffMs = 60000,
  } = options;
  bounded(batchSize, 1, 100);
  bounded(idleMs, 100, 3600000);
  bounded(busyMs, 10, idleMs);
  bounded(maxBackoffMs, idleMs, 3600000);
  if ((!runBilling && !notices) || (runBilling !== undefined && typeof runBilling !== 'function') ||
      (notices !== undefined && (typeof notices?.rpc !== 'function' || typeof notices?.send !== 'function')) ||
      (onEvent !== undefined && typeof onEvent !== 'function')) throw new TypeError('Invalid worker adapters');

  const stop = new AbortController();
  const status = new Map();
  let running;
  let state = 'idle';
  const lanes = [];
  if (runBilling) lanes.push(['billing', async () => {
    const count = bounded(await runBilling(batchSize), 0, batchSize);
    return { result: count ? 'processed' : 'empty', count };
  }]);
  if (notices) lanes.push(['notices', async () => {
    const result = await runNoticeTask(notices.rpc, notices.send);
    return { result, count: result === 'empty' ? 0 : 1 };
  }]);

  async function poll(lane, task) {
    let errors = 0;
    while (!stop.signal.aborted) {
      const start = performance.now();
      status.set(lane, { ...status.get(lane), lane, activeSince: Date.now() });
      let result, count;
      try {
        ({ result, count } = await task());
        errors = 0;
      } catch {
        // This includes lost acknowledgements. Never retry send() here.
        result = 'error';
        count = null;
        errors++;
      }
      const cap = Math.min(maxBackoffMs, idleMs * 2 ** Math.min(errors, 24));
      const delay = errors ? Math.round(cap * (0.75 + Math.random() / 4)) : count ? busyMs : idleMs;
      const event = Object.freeze({
        lane, result, count, consecutiveErrors: errors, finishedAt: Date.now(),
        durationMs: Math.round(performance.now() - start), nextPollMs: delay,
      });
      status.set(lane, event);
      // Observability must not affect dispatch or leak arbitrary exception contents.
      if (onEvent) {
        try { Promise.resolve(onEvent(event)).catch(() => {}); } catch { /* isolated observer */ }
      }
      if (stop.signal.aborted) break;
      try { await sleep(delay, undefined, { signal: stop.signal }); }
      catch (error) { if (!stop.signal.aborted) throw error; }
    }
  }

  return {
    start() {
      if (stop.signal.aborted) throw new Error('Worker already stopped');
      if (!running) {
        state = 'running';
        running = Promise.resolve()
          .then(() => Promise.all(lanes.map(args => poll(...args))))
          .then(() => { state = 'stopped'; });
      }
      return running;
    },
    stop() {
      if (state !== 'stopped') state = running ? 'stopping' : 'stopped';
      stop.abort();
      return running ?? Promise.resolve();
    },
    status() {
      return {
        state,
        lanes: Object.fromEntries([...status].map(([key, value]) => [key, { ...value }])),
      };
    },
  };
}
