import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { paymentTrace, type PaymentTrace } from '../_shared/payment-trace.ts';
import { createServiceClient } from '../_shared/supabase-clients.ts';
import { fulfillYooKassaPaymentIfSucceeded } from '../_shared/yookassa-fulfill.ts';
import { yookassaConfigured } from '../_shared/yookassa.ts';

/**
 * YooKassa payment.succeeded notification.
 * Re-fetches payment from YooKassa before fulfillment (do not trust body).
 */
Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) {
    return cors;
  }

  const trace = paymentTrace('webhook');
  return trace.run(() => handle(req, trace));
});

async function handle(req: Request, trace: PaymentTrace) {
  try {
    if (req.method !== 'POST') {
      return jsonResponse({ error: 'method not allowed' }, 405, req);
    }

    if (!yookassaConfigured()) {
      return jsonResponse({ error: 'YooKassa is not configured' }, 503, req);
    }

    const body = (await req.json()) as {
      type?: string;
      event?: string;
      object?: { id?: string };
    };

    const eventType = String(body.event ?? body.type ?? '').trim();
    if (eventType && eventType !== 'payment.succeeded') {
      trace.mark('ignored');
      return jsonResponse({ ok: true, ignored: eventType }, 200, req);
    }

    const paymentId = String(body.object?.id ?? '').trim();
    if (!paymentId) {
      return jsonResponse({ error: 'missing payment id' }, 400, req);
    }

    trace.stage('verify');
    await trace.link(paymentId);
    const admin = createServiceClient(trace.fetch);
    const result = await fulfillYooKassaPaymentIfSucceeded(admin, paymentId, { trace });

    return jsonResponse(
      {
        ok: true,
        payment_id: result.paymentId,
        fulfilled: result.fulfilled,
        idempotent: result.idempotent,
        kind: result.kind,
      },
      200,
      req,
    );
  } catch {
    return jsonResponse({
      error: 'Payment processing failed',
      attempt_id: trace.attemptId,
    }, 500, req);
  }
}
