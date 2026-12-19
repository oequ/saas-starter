import type { BillingSummary } from '@gorecore/ports';
import type { SupabaseClientService } from './supabase-client.service';
import { WebBillingAdapter } from './web-billing.adapter';

const row = {
  plan_id: 'pro', seats_limit: 10, seats_used: 2,
  subscription_status: 'active', emails_used_month: 0,
  emails_monthly_limit: 50000, emails_used_today: 0,
};

function setup(rpc: () => Promise<unknown>) {
  const client = { getClient: () => ({ rpc }) } as unknown as SupabaseClientService;
  const port = new WebBillingAdapter(null, client, {
    url: 'http://localhost', anonKey: 'fixture', billingProvider: 'custom',
  });
  const emitted: (BillingSummary | null)[] = [];
  port.summary$.subscribe(value => emitted.push(value));
  return { port, emitted };
}

describe('Production billing', () => {
  it('uses the server snapshot and preserves zero usage without a simulator', async () => {
    const { port, emitted } = setup(async () => ({ data: row }));
    const result = await port.getSummary('a');
    expect(result.ok).toBe(true);
    expect(emitted.at(-1)).toMatchObject({
      organizationId: 'a', planId: 'pro', status: 'active', seatsUsed: 2,
      meters: [{ metricId: 'emails_sent', consumed: 0, dailyConsumed: 0, limit: 50000 }],
    });
    port.clearSummary();
    expect(emitted.at(-1)).toBeNull();
  });

  it('rejects empty snapshots without inventing a plan', async () => {
    const { port, emitted } = setup(async () => ({ data: null }));
    expect((await port.getSummary('a')).ok).toBe(false);
    expect(emitted.at(-1)).toBeNull();
  });

  it('clears stale values when the server refuses access', async () => {
    let allowed = true;
    const { port, emitted } = setup(async () => allowed ? { data: row } :
      { error: { code: '42501', message: 'denied' } });
    await port.getSummary('a');
    allowed = false;
    expect((await port.getSummary('a')).ok).toBe(false);
    expect(emitted.at(-1)).toBeNull();
  });

  it('ignores a late response from the previous workspace', async () => {
    let resolve!: (value: unknown) => void;
    const slow = new Promise(done => { resolve = done; });
    let count = 0;
    const { port, emitted } = setup(async () => count++ ? { data: row } : slow);
    const first = port.getSummary('a');
    await port.getSummary('b');
    resolve({ data: row });
    await first;
    expect(emitted.filter(Boolean).map(x => x?.organizationId)).toEqual(['b']);
  });
});
