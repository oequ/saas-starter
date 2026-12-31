import type { PaymentTrace } from './payment-trace.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';

import { commitPayment, recordReview } from './billing-rpc.ts';
import {
  isPaidPlanId,
  YOOKASSA_PURPOSE_PLAN,
} from './plan-pricing.ts';
import { checkPaymentResponse, getYooKassaPayment, type YooKassaPayment } from './yookassa.ts';

export interface YooKassaFulfillResult {
  readonly paymentId: string;
  readonly status: string;
  readonly paid: boolean;
  readonly fulfilled: boolean;
  readonly idempotent: boolean;
  readonly needsReview?: boolean;
  readonly kind: 'plan' | 'unknown';
  readonly planId?: string;
  readonly currentPeriodEnd?: string | null;
}

/**
 * Verify payment via GET (never trust webhook body), then apply plan.
 */
export async function fulfillYooKassaPaymentIfSucceeded(
  admin: SupabaseClient,
  paymentId: string,
  options?: {
    readonly trace?: PaymentTrace;
    readonly paymentHint?: YooKassaPayment;
  },
): Promise<YooKassaFulfillResult> {
  const payment =
    options?.paymentHint ?? (await getYooKassaPayment(paymentId, options?.trace?.providerResponse));
  if (options?.paymentHint) checkPaymentResponse(paymentId, payment);
  const trace = options?.trace;
  await trace?.link(payment.id, true);
  trace?.stage('verify');
  trace?.mark('verified');
  const purpose = payment.metadata?.purpose?.trim() ?? '';
  const kind = purpose === YOOKASSA_PURPOSE_PLAN ? 'plan' : 'unknown';

  const base: YooKassaFulfillResult = {
    paymentId: payment.id,
    status: payment.status,
    paid: payment.paid,
    fulfilled: false,
    idempotent: false,
    kind,
  };

  if (payment.status !== 'succeeded' || !payment.paid) {
    trace?.mark(payment.status === 'canceled' ? 'canceled' : 'pending');
    return base;
  }

  trace?.stage('metadata');
  const orgId = payment.metadata?.org_id?.trim();
  if (!orgId) {
    throw new Error('Payment metadata.org_id missing');
  }

  if (kind !== 'plan') {
    throw new Error(`Unexpected payment purpose: ${purpose || '(empty)'}`);
  }

  const planId = payment.metadata?.plan_id?.trim() ?? '';
  const orderId = payment.metadata?.order_id;
  trace?.stage('subscription');
  let receipt;
  // Older manual checkouts have no mode. Do not treat an explicitly marked
  // recurring charge as a manual period or initiate any additional charges.
  const mode = payment.metadata?.billing_mode;
  if (mode !== undefined && mode !== 'manual') {
    receipt = await recordReview(admin, orgId, payment.id, payment.id, 'automatic', payment.amount);
  } else {
    if (orderId === undefined && !isPaidPlanId(planId)) throw new Error('Invalid metadata.plan_id');
    receipt = await commitPayment(admin, orgId, planId, payment.id, payment.amount, payment.created_at,
      orderId, payment.metadata?.user_id);
  }
  trace?.mark(receipt.result);
  if (receipt.result === 'needs_review') {
    if (!receipt.queued) throw new Error('Payment requires reconciliation');
    return { ...base, planId, needsReview: true, idempotent: receipt.duplicate };
  }

  // The intent is durable even if this immediate attempt is interrupted.
  trace?.stage('invoice');
  const { data, error } = await admin.rpc('finish_billing_invoice', {
    p_org: orgId, p_payment: payment.id,
  });
  if (error || data !== true) throw new Error('Invoice not confirmed');
  trace?.mark('saved');
  return {
    ...base,
    fulfilled: true,
    idempotent: receipt.result === 'duplicate',
    planId,
    currentPeriodEnd: receipt.periodEnd,
  };
}
