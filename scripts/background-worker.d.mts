type MaybePromise<T> = T | Promise<T>;
type Lane = 'billing' | 'notices';
type Result = 'processed' | 'accepted' | 'failed' | 'skipped' | 'unknown' | 'empty' | 'error';

export interface WorkerEvent {
  readonly lane: Lane;
  readonly result: Result;
  readonly count: number | null;
  readonly consecutiveErrors: number;
  readonly finishedAt: number;
  readonly durationMs: number;
  readonly nextPollMs: number;
}

export interface WorkerOptions {
  runBilling?: (batchSize: number) => MaybePromise<number>;
  notices?: {
    rpc: (name: 'reserve_notice' | 'dispatch_notice' | 'finish_notice',
      args: Record<string, string>) => MaybePromise<unknown>;
    send: (mail: {to: string; subject: string; text: string; idempotencyKey: string}) =>
      MaybePromise<'accepted' | 'failed' | 'unknown'>;
  };
  batchSize?: number;
  busyMs?: number;
  idleMs?: number;
  maxBackoffMs?: number;
  onEvent?: (event: WorkerEvent) => void | Promise<void>;
}

export interface Worker {
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): {
    state: 'idle' | 'running' | 'stopping' | 'stopped';
    lanes: Partial<Record<Lane, Partial<WorkerEvent> & {activeSince?: number}>>;
  };
}

export function createWorker(options: WorkerOptions): Worker;
