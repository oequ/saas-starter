import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';

type Receipt = { result: 'applied' | 'duplicate'; periodEnd: string } |
  { result: 'needs_review'; queued: boolean; duplicate: boolean };

export function rubMinor(amount: { value: string; currency: string }): number {
  if (amount.currency !== 'RUB' || typeof amount.value !== 'string' ||
      !/^[0-9]{1,7}\.[0-9]{2}$/.test(amount.value)) throw new Error('Invalid amount');
  const minor = Number(amount.value.replace('.', ''));
  if (minor < 1) throw new Error('Invalid amount');
  return minor;
}

export async function recordReview(
  admin: SupabaseClient, org: string, paymentId: string, reference: string,
  kind: 'refund' | 'automatic', amount: { value: string; currency: string },
) {
  const { data, error } = await admin.rpc('record_billing_review', {
    p_org: org, p_payment: paymentId, p_reference: reference, p_kind: kind,
    p_minor: rubMinor(amount), p_currency: amount.currency,
  });
  const receipt = readReceipt(data, error);
  if (receipt.result !== 'needs_review' || !receipt.queued) throw new Error('Review was not recorded');
  return receipt;
}

export async function commitPayment(
  admin: SupabaseClient, organizationId: string, planId: string, paymentId: string,
  amount: { value: string; currency: string }, createdAt: string | undefined,
  orderId?: string, buyerId?: string,
) {
  const { data, error } = await admin.rpc('commit_billing_payment', {
    p_order: orderId ?? null, p_buyer: orderId === undefined ? null : buyerId ?? '',
    p_payment: paymentId, p_org: organizationId, p_plan: planId,
    p_amount: rubMinor(amount), p_currency: amount.currency, p_created_at: createdAt ?? null,
  });
  return readReceipt(data, error);
}

function readReceipt(
  data: {result?: string; period_end?: string; queued?: boolean; duplicate?: boolean} | null, error: unknown,
): Receipt {
  if (error) throw new Error('Payment transaction failed');
  if (data?.result === 'needs_review') {
    return { result: 'needs_review', queued: data.queued === true, duplicate: data.duplicate === true };
  }
  if ((data?.result !== 'applied' && data?.result !== 'duplicate') ||
      typeof data.period_end !== 'string' || !Number.isFinite(Date.parse(data.period_end))) {
    throw new Error('Invalid payment receipt');
  }
  return { result: data.result, periodEnd: data.period_end };
}
