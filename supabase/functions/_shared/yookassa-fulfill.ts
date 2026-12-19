import type { PaymentTrace } from './payment-trace.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';

import { applyPaymentOnce } from './billing-rpc.ts';
import {
  isPaidPlanId,
  YOOKASSA_BILLING_PROVIDER,
  YOOKASSA_PURPOSE_PLAN,
} from './plan-pricing.ts';
import { getYooKassaPayment, type YooKassaPayment } from './yookassa.ts';

export interface YooKassaFulfillResult {
  readonly paymentId: string;
  readonly status: string;
  readonly paid: boolean;
  readonly fulfilled: boolean;
  readonly idempotent: boolean;
  readonly kind: 'plan' | 'unknown';
  readonly planId?: string;
  readonly currentPeriodEnd?: string | null;
}

function invoiceMinorUnits(value: string): number {
  const n = Number.parseFloat(value);
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.round(n * 100);
}

async function upsertYooKassaPaidInvoice(
  admin: SupabaseClient,
  organizationId: string,
  payment: YooKassaPayment,
): Promise<void> {
  const minor = invoiceMinorUnits(payment.amount.value);
  const { error } = await admin.rpc('upsert_organization_invoice', {
    p_organization_id: organizationId,
    p_provider: YOOKASSA_BILLING_PROVIDER,
    p_external_invoice_id: payment.id,
    p_invoice_number: payment.id,
    p_amount_due: minor,
    p_amount_paid: minor,
    p_currency: (payment.amount.currency || 'RUB').toLowerCase(),
    p_status: 'paid',
    p_invoice_created_at: payment.created_at ?? new Date().toISOString(),
    p_hosted_url: '',
    p_invoice_pdf: '',
  });
  if (error) {
    throw new Error(`upsert_organization_invoice: ${error.message}`);
  }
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
  if (!isPaidPlanId(planId)) {
    throw new Error('Invalid metadata.plan_id');
  }

  trace?.stage('subscription');
  const receipt = await applyPaymentOnce(admin, orgId, planId, payment.id);
  trace?.mark(receipt.result);
  if (receipt.result === 'needs_review') {
    throw new Error('Legacy payment requires reconciliation');
  }

  // A retry can repair the invoice without extending the committed subscription.
  trace?.stage('invoice');
  await upsertYooKassaPaidInvoice(admin, orgId, payment);
  trace?.mark('saved');
  return {
    ...base,
    fulfilled: true,
    idempotent: receipt.result === 'duplicate',
    planId,
    currentPeriodEnd: receipt.periodEnd,
  };
}
