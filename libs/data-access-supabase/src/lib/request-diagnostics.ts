// Shared by the browser and the standalone Deno bundle. Parity checked by test-core-server.
export interface RequestFailure {
  readonly at: string;
  readonly service: 'auth' | 'rest' | 'functions' | 'storage' | 'other';
  readonly status: number | null;
  readonly requestId: string | null;
  readonly durationMs: number;
}

export type FailureReporter = (failure: RequestFailure) => void;

function serviceOf(input: RequestInfo | URL): RequestFailure['service'] {
  const url = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
  switch (new URL(url, 'https://local.invalid').pathname.split('/')[1]) {
    case 'auth': return 'auth';
    case 'rest': return 'rest';
    case 'functions': return 'functions';
    case 'storage': return 'storage';
    default: return 'other';
  }
}

export function diagnosticFetch(report: FailureReporter, send = globalThis.fetch): typeof fetch {
  return async (input, init) => {
    const start = performance.now();
    function record(response?: Response) {
      try {
        const id = response?.headers.get('sb-request-id');
        const event: RequestFailure = {
          at: new Date().toISOString(),
          service: serviceOf(input),
          status: response?.status ?? null,
          requestId: id && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? id : null,
          durationMs: Math.round(performance.now() - start),
        };
        // A failed telemetry sink must never change SDK behavior.
        void Promise.resolve(report(event)).catch(() => {});
      } catch { /* diagnostic failures are non-fatal */ }
    }
    let response: Response;
    try {
      response = await send.call(globalThis, input, init);
    } catch (error) {
      record();
      throw error;
    }
    if (!response.ok) record(response);
    return response;
  };
}
