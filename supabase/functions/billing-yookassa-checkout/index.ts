import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { paymentTrace, type PaymentTrace } from '../_shared/payment-trace.ts';
import { isAllowedReturnUrl } from '../_shared/return-url.ts';
import {
  formatRubAmount,
  isPaidPlanId,
  PLAN_PRICE_RUB,
  YOOKASSA_PURPOSE_PLAN,
} from '../_shared/plan-pricing.ts';
import {
  assertOrgAdmin,
  createUserClient,
  requireUser,
} from '../_shared/supabase-clients.ts';
import {
  createYooKassaPayment,
  defaultYooKassaReturnUrl,
  yookassaConfigured,
} from '../_shared/yookassa.ts';

interface CheckoutBody {
  organization_id?: string;
  kind?: string;
  plan_id?: string;
  revision?: number;
  return_url?: string;
}

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) {
    return cors;
  }

  const trace = paymentTrace('checkout');
  return trace.run(() => handle(req, trace));
});

async function handle(req: Request, trace: PaymentTrace) {
  try {
    if (req.method !== 'POST') {
      return jsonResponse({ error: 'method not allowed' }, 405, req);
    }

    const body = (await req.json()) as CheckoutBody;
    const organizationId = body.organization_id?.trim() ?? '';
    const kind = body.kind?.trim() ?? 'plan';
    const returnUrl = body.return_url?.trim() || defaultYooKassaReturnUrl();

    if (!organizationId) {
      return jsonResponse({ error: 'missing required fields' }, 400, req);
    }

    if (kind !== 'plan') {
      return jsonResponse({ error: "kind must be 'plan'" }, 400, req);
    }

    if (!isAllowedReturnUrl(returnUrl)) {
      return jsonResponse({ error: 'return_url origin not allowed' }, 400, req);
    }

    if (!yookassaConfigured()) {
      return jsonResponse({ error: 'YooKassa is not configured' }, 503, req);
    }

    trace.stage('authorize');
    const userClient = createUserClient(req, trace.fetch);
    const user = await requireUser(userClient);
    await assertOrgAdmin(userClient, organizationId, user.id);

    const planId = body.plan_id?.trim().toLowerCase() ?? '';
    if (body.revision !== undefined && (!Number.isSafeInteger(body.revision) || body.revision < 1)) {
      return jsonResponse({ error: 'Invalid price revision' }, 400, req);
    }
    const { data: order, error } = await userClient.rpc('open_plan_order', {
      p_org: organizationId, p_plan: planId, p_revision: body.revision ?? null,
    });
    if (error?.code === '22023') {
      return jsonResponse({ error: 'Offer unavailable. Refresh the catalog.' }, 409, req);
    }
    if (error) throw new Error('Order creation failed');
    if (order?.result === 'needs_review' && order.queued === true) {
      trace.mark('needs_review');
      return jsonResponse({ outcome: 'needs_review', error: 'billingReviewRequired' }, 409, req);
    }
    let amountValue: string;
    if (order) {
      if (!Number.isSafeInteger(order.amount_minor) || order.amount_minor <= 0 ||
          order.currency !== 'RUB' || !order.order_id || order.revision !== body.revision ||
          order.plan_key !== planId) throw new Error('Invalid order');
      amountValue = (order.amount_minor / 100).toFixed(2);
    } else if (isPaidPlanId(planId) && body.revision === undefined) {
      amountValue = formatRubAmount(PLAN_PRICE_RUB[planId]);
    } else {
      return jsonResponse({ error: 'Unknown plan' }, 400, req);
    }

    const metadata: Record<string, string> = {
      ...(order ? { order_id: order.order_id } : {}),
      org_id: organizationId,
      user_id: user.id,
      purpose: YOOKASSA_PURPOSE_PLAN,
      billing_mode: 'manual',
      plan_id: planId,
    };

    trace.stage('create');
    const payment = await createYooKassaPayment({
      amountValue,
      returnUrl,
      description: `Тариф ${planId}`,
      metadata,
      onResponse: trace.providerResponse,
      idempotenceKey: order?.order_id ?? crypto.randomUUID(),
    });

    await trace.link(payment.id, true);
    const confirmationUrl = payment.confirmation?.confirmation_url;
    if (!confirmationUrl) {
      return jsonResponse(
        { error: 'YooKassa did not return confirmation_url', attempt_id: trace.attemptId },
        502,
        req,
      );
    }

    trace.mark('ready');
    return jsonResponse(
      {
        operation_id: trace.operationId,
        payment_id: payment.id,
        confirmation_url: confirmationUrl,
        url: confirmationUrl,
        amount_rub: Number(amountValue),
        ...(order ? { revision: order.revision, order_id: order.order_id } : {}),
        kind,
        plan_id: planId,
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
