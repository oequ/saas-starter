import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { paymentTrace, type PaymentTrace } from '../_shared/payment-trace.ts';
import { createServiceClient } from '../_shared/supabase-clients.ts';
import { fulfillYooKassaPaymentIfSucceeded } from '../_shared/yookassa-fulfill.ts';
import { getYooKassaPayment, getYooKassaRefund, yookassaConfigured } from '../_shared/yookassa.ts';
import { recordReview, rubMinor } from '../_shared/billing-rpc.ts';
import { YOOKASSA_PURPOSE_PLAN } from '../_shared/plan-pricing.ts';

/**
 * YooKassa payment.succeeded and refund.succeeded notifications.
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
    if (eventType === 'refund.succeeded') {
      const id = String(body.object?.id ?? '').trim();
      if (!id) return jsonResponse({ error: 'missing refund id' }, 400, req);
      trace.stage('verify');
      const refund = await getYooKassaRefund(id, trace.providerResponse);
      const payment = await getYooKassaPayment(refund.payment_id, trace.providerResponse);
      const org = payment.metadata?.org_id?.trim();
      if (!org || payment.id !== refund.payment_id || payment.status !== 'succeeded' ||
          payment.metadata?.purpose !== YOOKASSA_PURPOSE_PLAN || rubMinor(refund.amount) > rubMinor(payment.amount)) {
        throw new Error('Refund reference mismatch');
      }
      await trace.link(payment.id, true);
      trace.mark('verified');
      const review = await recordReview(createServiceClient(trace.fetch), org, payment.id, id, 'refund', refund.amount);
      trace.mark('needs_review');
      return jsonResponse({ ok: true, needs_review: true, idempotent: review.duplicate }, 200, req);
    }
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
        needs_review: result.needsReview ?? false,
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
