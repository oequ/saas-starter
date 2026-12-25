import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { paymentTrace, type PaymentTrace } from '../_shared/payment-trace.ts';
import {
  assertOrgAdmin,
  createServiceClient,
  createUserClient,
  requireUser,
} from '../_shared/supabase-clients.ts';
import { fulfillYooKassaPaymentIfSucceeded } from '../_shared/yookassa-fulfill.ts';
import { getYooKassaPayment, yookassaConfigured } from '../_shared/yookassa.ts';

interface StatusBody {
  organization_id?: string;
  payment_id?: string;
}

/** Return-poll: verify payment ownership via metadata.org_id, then fulfill. */
Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) {
    return cors;
  }

  const trace = paymentTrace('poll');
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

    const body = (await req.json()) as StatusBody;
    const organizationId = body.organization_id?.trim() ?? '';
    const paymentId = body.payment_id?.trim() ?? '';
    if (!organizationId || !paymentId) {
      return jsonResponse({ error: 'missing required fields' }, 400, req);
    }

    trace.stage('authorize');
    const userClient = createUserClient(req, trace.fetch);
    const user = await requireUser(userClient);
    await assertOrgAdmin(userClient, organizationId, user.id);

    trace.stage('verify');
    await trace.link(paymentId);
    const payment = await getYooKassaPayment(paymentId, trace.providerResponse);
    trace.stage('ownership');
    const paymentOrg = payment.metadata?.org_id?.trim() ?? '';
    if (paymentOrg !== organizationId) {
      return jsonResponse({ error: 'payment org mismatch' }, 403, req);
    }

    const admin = createServiceClient(trace.fetch);
    const result = await fulfillYooKassaPaymentIfSucceeded(admin, paymentId, {
      paymentHint: payment, trace,
    });

    return jsonResponse(
      {
        operation_id: trace.operationId,
        payment_id: result.paymentId,
        status: result.status,
        paid: result.paid,
        fulfilled: result.fulfilled,
        idempotent: result.idempotent,
        kind: result.kind,
        plan_id: result.planId ?? null,
        outcome: result.needsReview ? 'needs_review' :
          result.status === 'canceled'
            ? 'canceled'
            : result.fulfilled
              ? 'fulfilled'
              : 'pending',
      },
      200,
      req,
    );
  } catch (err) {
    if (err instanceof Response) {
      return err;
    }
    return jsonResponse({
      error: 'Payment processing failed',
      attempt_id: trace.attemptId,
    }, 500, req);
  }
}
