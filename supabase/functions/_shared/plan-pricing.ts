/** Server-side RUB plan prices — never trust the client amount. */

export const PLAN_PRICE_RUB = {
  free: 0,
  pro: 2490,
  team: 4990,
} as const;

export type PaidPlanId = 'pro' | 'team';

export const YOOKASSA_PURPOSE_PLAN = 'plan';
export const YOOKASSA_BILLING_PROVIDER = 'yookassa';

export function isPaidPlanId(id: string): id is PaidPlanId {
  return id === 'pro' || id === 'team';
}

export function formatRubAmount(rub: number): string {
  return `${Math.round(rub)}.00`;
}
