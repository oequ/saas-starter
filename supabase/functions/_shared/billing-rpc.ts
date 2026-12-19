import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';
import type { PaidPlanId } from './plan-pricing.ts';

export async function applyPaymentOnce(
  admin: SupabaseClient, organizationId: string, planId: PaidPlanId, paymentId: string,
): Promise<{ result: 'applied' | 'duplicate'; periodEnd: string } | { result: 'needs_review' }> {
  const { data, error } = await admin.rpc('apply_yookassa_payment_once', {
    p_organization_id: organizationId,
    p_plan_id: planId,
    p_payment_id: paymentId,
  });
  if (error) throw new Error('Payment transaction failed');
  if (data?.result === 'needs_review') return { result: 'needs_review' };
  if ((data?.result !== 'applied' && data?.result !== 'duplicate') ||
      typeof data.period_end !== 'string' || !Number.isFinite(Date.parse(data.period_end))) {
    throw new Error('Invalid payment receipt');
  }
  return { result: data.result, periodEnd: data.period_end };
}
