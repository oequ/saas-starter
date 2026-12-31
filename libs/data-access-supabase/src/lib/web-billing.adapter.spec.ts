import { BehaviorSubject, firstValueFrom, Subscription } from 'rxjs';
import type { AuthSession, BillingSummary } from '@gorecore/ports';
import type { ModuleContext } from '../core';
import { billing } from '../billing';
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

  it('clears cached billing data while the same user must confirm a second factor', async () => {
    const session: AuthSession = {
      user: { id: 'one', email: 'one@example.invalid', displayName: null },
      claims: { sub: 'one', org: null },
    };
    const session$ = new BehaviorSubject<AuthSession | null>(session);
    const lifetime = new Subscription();
    const port = billing({
      lifetime, auth: { session$ }, config: {},
      supabase: { getClient: () => ({ rpc: async () => ({ data: row }) }) },
    } as unknown as ModuleContext);
    expect((await port.getSummary('a')).ok).toBe(true);
    expect(await firstValueFrom(port.summary$)).not.toBeNull();
    session$.next({ ...session, pendingFactors: [] });
    expect(await firstValueFrom(port.summary$)).toBeNull();
    lifetime.unsubscribe();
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

describe('Hosted checkout confirmation', () => {
  const paid = { payment_id: 'p1', outcome: 'fulfilled', status: 'succeeded', paid: true, fulfilled: true };
  function checkout() {
    const stored = new Map<string,string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key:string) => stored.get(key) ?? null,
      setItem: (key:string, value:string) => stored.set(key, value),
      removeItem: (key:string) => stored.delete(key),
    });
    const rpc = vi.fn(async (): Promise<unknown> => ({ data: row }));
    const status = vi.fn(async (): Promise<unknown> => ({data:paid}));
    let count = 0;
    const invoke = async (name:string) => name === 'billing-yookassa-checkout'
      ? {data:{url:'https://example.invalid/pay',payment_id:'p' + ++count}}
      : status();
    const client = { getClient: () => ({rpc,functions:{invoke}}) } as unknown as SupabaseClientService;
    const port = new WebBillingAdapter(null,client,{url:'http://localhost',anonKey:'fixture',billingProvider:'custom'});
    const start = () => port.createCheckoutSession('a','pro',1);
    return { start, confirm: () => port.confirmCheckout('a'), rpc, status, port };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('does not use a paid summary as confirmation of an old link', async () => {
    const {confirm, rpc, status} = checkout();
    expect((await confirm()).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it('refreshes only after a linked payment is fulfilled and never replays it', async () => {
    const {start, confirm, rpc, status} = checkout();
    await start();
    expect((await confirm()).ok).toBe(true);
    expect(status.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
    expect((await confirm()).ok).toBe(false);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{...paid, outcome:'canceled', status:'canceled', paid:false, fulfilled:false}, 'billingCanceled'],
    [{...paid, outcome:'needs_review', fulfilled:false}, 'billingReviewRequired'],
    [{...paid, payment_id:'other'}, 'billingUnconfirmed'],
    [{...paid, paid:false}, 'billingUnconfirmed'],
    [{...paid, fulfilled:false}, 'billingUnconfirmed'],
    [{...paid, status:'pending'}, 'billingUnconfirmed'],
  ] as const)('rejects inconsistent or unresolved evidence %#', async (data, reason) => {
    const {start, confirm, status, rpc} = checkout();
    await start();
    status.mockResolvedValue({data});
    expect(await confirm()).toMatchObject({ok:false, error:{reason}});
    expect(rpc).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('retains the payment across pending and transport failures without starting another checkout', async () => {
    vi.useFakeTimers();
    const {start, confirm, status} = checkout();
    await start();
    status.mockResolvedValue({data:{...paid, outcome:'pending',status:'pending',paid:false,fulfilled:false}});
    const pending = confirm();
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({ok:false,error:{reason:'billingPending'}});
    expect(status).toHaveBeenCalledTimes(8);
    status.mockRejectedValueOnce(new Error('offline'));
    expect(await confirm()).toMatchObject({ok:false,error:{reason:'billingUnconfirmed'}});
    status.mockResolvedValue({data:paid});
    expect((await confirm()).ok).toBe(true);
  });

  it('waits for fulfillment when the first reply is pending', async () => {
    vi.useFakeTimers();
    const { start, confirm, status, rpc } = checkout();
    await start();
    status.mockResolvedValueOnce({ data: {
      ...paid, outcome: 'pending', status: 'pending', paid: false, fulfilled: false,
    } });
    const result = confirm();
    await vi.advanceTimersByTimeAsync(399);
    expect(rpc).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect((await result).ok).toBe(true);
    expect(status).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('can retry a failed summary read without creating another payment', async () => {
    const { start, confirm, rpc, status } = checkout();
    await start();
    rpc.mockRejectedValueOnce(new Error('offline'));
    expect(await confirm()).toMatchObject({ ok: false, error: { reason: 'billingRefreshFailed' } });
    expect((await confirm()).ok).toBe(true);
    expect(status).toHaveBeenCalledTimes(2);
    expect((await confirm()).ok).toBe(false);
  });

  it('retains the payment when the summary RPC reports an error', async () => {
    const { start, confirm, rpc } = checkout();
    await start();
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } });
    expect(await confirm()).toMatchObject({ ok: false, error: { reason: 'billingRefreshFailed' } });
    expect((await confirm()).ok).toBe(true);
  });

  it('keeps the selected workspace when confirmation for the previous one arrives late', async () => {
    const { start, confirm, port, status } = checkout();
    const seen: (string | null)[] = [];
    port.summary$.subscribe(value => seen.push(value?.organizationId ?? null));
    await port.getSummary('a');
    await start();
    status.mockImplementationOnce(async () => {
      await port.getSummary('b');
      return { data: paid };
    });
    await confirm();
    expect(seen.slice(seen.indexOf('b'))).toEqual(['b']);
  });

  it('does not consume a newer checkout during the final summary read', async () => {
    const { start, confirm, rpc, status } = checkout();
    await start();
    rpc.mockImplementationOnce(async () => {
      await start();
      return { data: row };
    });
    expect((await confirm()).ok).toBe(false);
    status.mockResolvedValue({ data: { ...paid, payment_id: 'p2' } });
    expect((await confirm()).ok).toBe(true);
  });

  it('keeps a later checkout if the first response arrives late', async () => {
    const {start, confirm, status} = checkout();
    await start();
    status.mockImplementationOnce(async () => {
      await start();
      return {data:paid};
    });
    expect((await confirm()).ok).toBe(false);
    status.mockResolvedValue({data:{...paid,payment_id:'p2'}});
    expect((await confirm()).ok).toBe(true);
  });
});
