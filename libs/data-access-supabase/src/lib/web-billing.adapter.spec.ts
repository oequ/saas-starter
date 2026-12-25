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
  it('schedules a stop and resumes without replacing the paid period', async () => {
    const rpc = vi.fn(async (_method?: string, args?: {p_org: string; p_cancel: boolean}) => ({
      data: {organization_id: args?.p_org, cancel_at_period_end: args?.p_cancel, period_end:'2027-01-01T00:00:00Z'},
    }));
    const { port } = setup(rpc);
    expect((await port.cancelSubscription('a','')).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('set_plan_cancellation',{p_org:'a',p_cancel:true});
    expect((await port.versions!.setCancellation!('a',false)).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('set_plan_cancellation',{p_org:'a',p_cancel:false});
    const missing = setup(async () => ({ data:null }));
    expect((await missing.port.cancelSubscription('a','')).ok).toBe(false);
  });

  it('distinguishes an empty catalog from legacy pricing', async () => {
    for (const data of [null, []]) {
      const { port } = setup(async () => ({ data }));
      expect(await port.versions!.list()).toMatchObject({ ok: true, data });
    }
  });

  it('keeps personal grants separate from workspace decisions', async () => {
    const data = { feature: 'reports', scope: 'personal', organization_id: null, allowed: true };
    const { port } = setup(async () => ({ data }));
    expect(await port.versions!.access('reports')).toMatchObject({ ok: true, data });
    expect((await port.versions!.access('reports', 'other')).ok).toBe(false);
  });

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
