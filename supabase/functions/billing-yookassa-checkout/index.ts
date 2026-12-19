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
    if (!isPaidPlanId(planId)) {
      return jsonResponse({ error: 'plan_id must be pro or team' }, 400, req);
    }

    const amountRub = PLAN_PRICE_RUB[planId];
    const metadata: Record<string, string> = {
      org_id: organizationId,
      user_id: user.id,
      purpose: YOOKASSA_PURPOSE_PLAN,
      plan_id: planId,
    };

    trace.stage('create');
    const payment = await createYooKassaPayment({
      amountValue: formatRubAmount(amountRub),
      returnUrl,
      description: `Тариф ${planId}`,
      metadata,
      onResponse: trace.providerResponse,
      idempotenceKey: crypto.randomUUID(),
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
        amount_rub: amountRub,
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
