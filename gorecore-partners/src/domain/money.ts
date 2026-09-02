/** Integer RUB. 10_000 at 2000 bps → 2_000. Never scatter this formula. */
export function commissionAmount(qualifyingAmount: number, rateBps: number): number {
  if (!Number.isInteger(qualifyingAmount) || !Number.isInteger(rateBps)) {
    throw new Error('qualifying_amount and rate_bps must be integers');
  }
  if (qualifyingAmount < 0 || rateBps < 0) {
    throw new Error('qualifying_amount and rate_bps must be non-negative');
  }
  return Math.trunc((qualifyingAmount * rateBps) / 10_000);
}

export const DEFAULT_RULE = {
  code: 'gorecore-partner-v1',
  version: 1,
  rateBps: 2000,
  durationMonths: 12,
  holdDays: 30,
} as const;

export function addUtcDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

export function addUtcMonths(iso: string, months: number): string {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
}

export function isBefore(a: string, b: string): boolean {
  return Date.parse(a) < Date.parse(b);
}

export function isOnOrBefore(a: string, b: string): boolean {
  return Date.parse(a) <= Date.parse(b);
}
