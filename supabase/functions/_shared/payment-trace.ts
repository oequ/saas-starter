import { diagnosticFetch } from './request-diagnostics.ts';

type Route = 'checkout' | 'webhook' | 'poll';
type Stage = 'validate' | 'authorize' | 'create' | 'verify' | 'ownership'
  | 'metadata' | 'subscription' | 'invoice';
type Result = 'started' | 'ready' | 'ignored' | 'verified' | 'pending' | 'canceled'
  | 'needs_review' | 'duplicate' | 'applied' | 'failed' | 'saved';

// One attempt per HTTP invocation. The payment reference is only a search key,
// never a proof of payment, authorization token or idempotency key.
export function paymentTrace(route: Route) {
  const attemptId = crypto.randomUUID();
  const start = performance.now();
  let stage: Stage = 'validate';
  let operationId: string | null = null;
  let verified = false;

  function emit(result: Result | 'completed' | 'rejected' | 'sdk_failure' | 'provider_error',
    status?: number | null, requestId?: string | null) {
    try {
      const line = JSON.stringify({
        event: 'billing.payment', at: new Date().toISOString(), route, attemptId,
        operationId, verified, stage, result, status, requestId,
        elapsedMs: Math.round(performance.now() - start),
      });
      if (result === 'failed' || result === 'sdk_failure' || result === 'provider_error') console.warn(line);
      else console.info(line);
    } catch { /* Logging cannot change the payment outcome. */ }
  }

  return {
    attemptId,
    providerResponse(status: number) {
      if (status >= 400) emit('provider_error', status);
    },
    get operationId() { return operationId; },
    async link(paymentId: string, fromProvider = false) {
      try {
        const bytes = new TextEncoder().encode('gorecore:yookassa:v1:' + paymentId);
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        operationId = Array.from(hash.slice(0, 16), n => n.toString(16).padStart(2, '0')).join('');
        verified = fromProvider;
      } catch {
        operationId = null;
        verified = false;
      }
    },
    stage(next: Stage) { stage = next; },
    mark(result: Result) { emit(result); },
    fetch: diagnosticFetch(e => emit('sdk_failure', e.status, e.requestId)),
    async run(handler: () => Promise<Response>) {
      emit('started');
      try {
        const response = await handler();
        emit(response.ok ? 'completed' : response.status >= 500 ? 'failed' : 'rejected', response.status);
        return response;
      } catch (error) {
        emit('failed', 500);
        throw error;
      }
    },
  };
}

export type PaymentTrace = ReturnType<typeof paymentTrace>;
