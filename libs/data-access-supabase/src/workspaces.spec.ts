import { BehaviorSubject, firstValueFrom, Subscription } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { portOk, type AuthSession, type OrgContextClaim } from '@gorecore/ports';
import type { ModuleContext } from './core';
import { SupabaseAuthAdapter } from './lib/supabase-auth.adapter';
import { workspaces } from './workspaces';

function session(id: string, org: OrgContextClaim | null = null): AuthSession {
  return {
    user: { id, email: id + '@example.invalid', displayName: null },
    claims: { sub: id, org },
  };
}

function row(slug: string) {
  return { id: slug, slug, name: slug, created_at: '2025-01-01', logo_url: null };
}

function fixture() {
  const session$ = new BehaviorSubject<AuthSession | null>(null);
  const verify = vi.fn(async () => portOk(session$.value?.user ?? null));
  const list = vi.fn(async () => ({
    data: [row('alpha'), row('beta')],
    error: null as { code: string; message: string } | null,
  }));
  const role = vi.fn(async () => ({ data: { role: 'owner' }, error: null }));
  const claims = vi.fn((org: OrgContextClaim | null) => {
    if (session$.value) session$.next(session(session$.value.user.id, org));
  });
  const api = {
    from: () => ({
      select() { return this; },
      eq() { return this; },
      order: list,
      maybeSingle: role,
      update() { return this; },
      single: async () => ({ data: { organization_id: 'alpha', user_id: 'two', role: 'admin' } }),
    }),
    rpc: async () => ({ data: row('beta'), error: null }),
  };
  const lifetime = new Subscription();
  const context = {
    lifetime, supabase: { getClient: () => api },
    auth: { session$, getVerifiedUser: verify, setSessionClaims: claims,
      persistActiveOrgSlug: async () => portOk(undefined) },
  };
  const ports = workspaces(context as unknown as ModuleContext);
  return { ...ports, session$, lifetime, verify, list, role, claims };
}

describe('workspace reads', () => {
  it('waits for the second factor and clears the workspace if a challenge returns', async () => {
    const { org, session$, verify } = fixture();
    const pending = { ...session('one'), pendingFactors: [{ id: 'a', name: 'Phone' }] };
    session$.next(pending);
    expect(verify).not.toHaveBeenCalled();
    session$.next(session('one'));
    await org.listOrganizations();
    expect(verify).toHaveBeenCalledOnce();
    expect(await firstValueFrom(org.organizations$)).not.toHaveLength(0);
    session$.next(pending);
    expect(await firstValueFrom(org.organizations$)).toEqual([]);
    expect(await firstValueFrom(org.activeOrganization$)).toBeNull();
  });

  it('shares the initial load and overlapping calls but reads again after settlement', async () => {
    const { org, session$, verify, list, role } = fixture();
    expect(verify).not.toHaveBeenCalled();
    session$.next(session('one'));
    const reads = Array.from({ length: 5 }, () => org.listOrganizations());
    session$.next(session('one'));
    expect((await Promise.all(reads)).every(result => result.ok)).toBe(true);
    for (const fn of [verify, list, role]) expect(fn).toHaveBeenCalledTimes(1);
    await org.listOrganizations();
    for (const fn of [verify, list, role]) expect(fn).toHaveBeenCalledTimes(2);
  });

  it('isolates instances and does not apply the previous user’s delayed role', async () => {
    const a = fixture();
    const b = fixture();
    const old = Promise.withResolvers<Awaited<ReturnType<typeof a.role>>>();
    const started = Promise.withResolvers<void>();
    a.role.mockImplementationOnce(() => { started.resolve(); return old.promise; });
    a.session$.next(session('one'));
    const previous = a.org.listOrganizations();
    await started.promise;
    b.session$.next(session('two'));
    await b.org.listOrganizations();
    expect(b.claims).toHaveBeenCalledTimes(1);
    a.list.mockResolvedValueOnce({ data: [row('gamma')], error: null });
    a.session$.next(session('two'));
    await a.org.listOrganizations();
    old.resolve({ data: { role: 'admin' }, error: null });
    expect((await previous).ok).toBe(false);
    expect(a.claims).toHaveBeenCalledTimes(1);
    expect((await firstValueFrom(a.org.activeOrganization$))?.slug).toBe('gamma');
    expect((await firstValueFrom(b.org.activeOrganization$))?.slug).toBe('alpha');
  });

  it('drops old reads across logout, even on sign-in as the same user', async () => {
    const { org, session$, verify } = fixture();
    session$.next(session('one'));
    await org.listOrganizations();
    const old = org.listOrganizations();
    session$.next(null);
    expect(await firstValueFrom(org.organizations$)).toEqual([]);
    expect(await firstValueFrom(org.activeOrganization$)).toBeNull();
    const next = Promise.withResolvers<Awaited<ReturnType<typeof verify>>>();
    verify.mockImplementationOnce(() => next.promise);
    session$.next(session('one'));
    expect((await old).ok).toBe(false);
    const another = org.listOrganizations();
    expect(verify).toHaveBeenCalledTimes(3);
    next.resolve(portOk(session('one').user));
    expect((await another).ok).toBe(true);
  });

  it('does not repopulate state after disposal', async () => {
    const { session$, org, lifetime, claims } = fixture();
    session$.next(session('one'));
    const old = org.listOrganizations();
    lifetime.unsubscribe();
    session$.next(session('two'));
    expect((await old).ok).toBe(false);
    expect(await firstValueFrom(org.organizations$)).toEqual([]);
    expect(claims).not.toHaveBeenCalled();
  });

  it('preserves an explicit selection over an earlier list response', async () => {
    const { session$, org } = fixture();
    session$.next(session('one'));
    await org.listOrganizations();
    const old = org.listOrganizations();
    await org.selectOrganization('beta');
    expect((await old).ok).toBe(false);
    expect((await firstValueFrom(org.activeOrganization$))?.slug).toBe('beta');
    const refresh = org.listOrganizations();
    await org.selectPersonal();
    expect((await refresh).ok).toBe(false);
    expect(await firstValueFrom(org.activeOrganization$)).toBeNull();
  });

  it('starts a new read after a role change and an accepted invitation', async () => {
    const { session$, org, onboarding, role, list } = fixture();
    session$.next(session('one'));
    await org.listOrganizations();
    const earlier = org.listOrganizations();
    session$.next(session('one', { organizationId: 'alpha', role: 'member' }));
    role.mockResolvedValueOnce({ data: { role: 'member' }, error: null });
    expect((await earlier).ok).toBe(false);
    await org.listOrganizations();
    expect(session$.value?.claims.org?.role).toBe('member');
    const old = org.listOrganizations();
    await onboarding.claimInvitation('invite');
    list.mockResolvedValueOnce({ data: [row('new')], error: null });
    const current = await org.listOrganizations();
    expect((await old).ok).toBe(false);
    expect(current.ok && current.data[0]?.slug).toBe('new');
  });

  it('does not reuse a read started before a successful membership update', async () => {
    const { session$, org, list, role } = fixture();
    session$.next(session('one'));
    await org.listOrganizations();
    const previous = Promise.withResolvers<Awaited<ReturnType<typeof list>>>();
    list.mockImplementationOnce(() => previous.promise);
    const old = org.listOrganizations();
    role.mockResolvedValueOnce({ data: { role: 'member' }, error: null });
    expect((await org.updateMemberRole('alpha', 'two', { role: 'admin' })).ok).toBe(true);
    expect((await org.listOrganizations()).ok).toBe(true);
    previous.resolve({ data: [], error: null });
    expect((await old).ok).toBe(false);
    expect(await firstValueFrom(org.organizations$)).toHaveLength(2);
  });

  it('shares failures and permits an immediate retry', async () => {
    const { session$, org, list, verify } = fixture();
    list.mockRejectedValueOnce(new Error('offline'));
    session$.next(session('one'));
    const reads = await Promise.all([org.listOrganizations(), org.listOrganizations()]);
    expect(reads.every(r => !r.ok)).toBe(true);
    expect(list).toHaveBeenCalledTimes(1);
    verify.mockResolvedValueOnce(portOk(session('other').user));
    expect((await org.listOrganizations()).ok).toBe(false);
    expect(list).toHaveBeenCalledTimes(1);
    expect((await org.listOrganizations()).ok).toBe(true);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('returns a database error to all readers and keeps the next read fresh', async () => {
    const { session$, org, list } = fixture();
    session$.next(session('one'));
    await org.listOrganizations();
    list.mockResolvedValueOnce({ data: [], error: { code: '42501', message: 'denied' } });
    const first = org.listOrganizations();
    const second = org.listOrganizations();
    expect((await first).ok).toBe(false);
    expect((await second).ok).toBe(false);
    list.mockResolvedValueOnce({ data: [], error: null });
    expect(await org.listOrganizations()).toEqual(portOk([]));
    expect(await firstValueFrom(org.activeOrganization$)).toBeNull();
    expect(session$.value?.claims.org).toBeNull();
  });

  it('removes a local role override when the authentication provider switches users', async () => {
    let notify!: (event: string, value: Pick<AuthSession, 'user'>) => void;
    const provider = {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange(listener: typeof notify) {
        notify = listener;
        return { data: { subscription: { unsubscribe() {} } } };
      },
      refreshSession: async () => ({ data: { session: { user: session('two').user } } }),
    };
    const auth = new SupabaseAuthAdapter({
      getClient: () => ({ auth: provider }),
    } as unknown as ModuleContext['supabase'], null);
    await Promise.resolve();
    notify('SIGNED_IN', session('one'));
    auth.setSessionClaims({ organizationId: 'alpha', role: 'owner' });
    await auth.refreshSession();
    const next = await firstValueFrom(auth.session$);
    expect(next?.user.id).toBe('two');
    expect(next?.claims.org).toBeNull();
    auth.dispose();
  });
});
