import type { Session } from '@supabase/supabase-js';
import { firstValueFrom } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SupabaseAuthAdapter } from './supabase-auth.adapter';
import type { SupabaseClientService } from './supabase-client.service';
import { mapSession } from './supabase-session.mapper';

const at = '2026-03-08T11:00:00Z';
const current = {
  id: 'one', device: 'Windows', browser: 'Edge', current: true, createdAt: at, lastActiveAt: at,
};
const snapshot = { sessions: [current], enforced: true };
const factor = { id: 'first', factor_type: 'totp', friendly_name: 'Primary', status: 'verified' };

function session(id = 'one', aal = 'aal1', factors: typeof factor[] = [], sid = id): Session {
  return {
    user: { id, email: 'account@example.test', factors, app_metadata: {}, user_metadata: {} },
    access_token: 'fixture.' + btoa(JSON.stringify({ aal, session_id: sid })) + '.fixture',
  } as unknown as Session;
}

function provider(initial: Session | null = null) {
  let notify!: (event: string, value: Session | null) => void;
  const mfa = {
    enroll: vi.fn(),
    listFactors: vi.fn(),
    challengeAndVerify: vi.fn(),
    getAuthenticatorAssuranceLevel: vi.fn(),
    unenroll: vi.fn(async () => ({ error: null })),
  };
  const auth = {
    mfa,
    signInWithPassword: vi.fn().mockResolvedValue({ data: { session: session('one', 'aal1', [factor], 'replacement') }, error: null }),
    getSession: vi.fn(async () => ({ data: { session: initial } })),
    getUser: vi.fn(),
    onAuthStateChange(listener: typeof notify) {
      notify = listener;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    signOut: vi.fn(async (_options: { scope: string }) => ({ error: null })),
    refreshSession: vi.fn(async () => ({ error: null })),
    updateUser: vi.fn(async () => ({ error: null })),
  };
  const rpc = vi.fn().mockResolvedValue({ data: snapshot, error: null });
  const verifier = {
    signInWithPassword: vi.fn().mockResolvedValue({ data: { session: session('one', 'aal1', [factor], 'temporary') }, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  };
  const adapter = new SupabaseAuthAdapter({
    passwordVerifier: () => verifier,
    getClient: () => ({ auth, rpc }),
  } as unknown as SupabaseClientService, null);
  return { adapter, verifier, security: adapter.accountSecurity, rpc, auth, notify, mfa };
}

describe('session transitions', () => {
  it('waits for the initial identity and the delayed recovery callback', async () => {
    const { auth, notify, adapter } = provider(session());
    let finish!: (value: unknown) => void;
    auth.getUser.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const settled = vi.fn();
    const status = adapter.isPasswordRecoveryActive().then(settled);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(settled).not.toHaveBeenCalled();
    setTimeout(() => notify('PASSWORD_RECOVERY', session()), 0);
    finish({ data: { user: session().user } });
    await status;
    expect(settled).toHaveBeenCalledWith({ ok: true, data: true });
    notify('PASSWORD_RECOVERY', session('two'));
    expect((await firstValueFrom(adapter.session$))?.user.id).toBe('two');
  });

  it('requires a new verification before reusing a failed restoration on focus', async () => {
    const { auth, notify, adapter } = provider(session());
    auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 500 } })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { user: session().user }, error: null });
    await adapter.isPasswordRecoveryActive();
    const seen: string[] = [];
    const sub = adapter.session$.subscribe(s => { if (s) seen.push(s.user.id); });
    notify('SIGNED_IN', session());
    await vi.waitFor(() => expect(auth.getUser).toHaveBeenCalledTimes(2));
    expect(seen).toEqual([]);
    notify('SIGNED_IN', session());
    await vi.waitFor(() => expect(seen).toEqual(['one']));
    expect(auth.signOut).not.toHaveBeenCalled();
    sub.unsubscribe();
  });

  it('discards a late verification if the user signed out during a retry', async () => {
    const { auth, notify, adapter } = provider(session());
    let finish!: (value: unknown) => void;
    auth.getUser.mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await adapter.isPasswordRecoveryActive();
    notify('SIGNED_IN', session());
    await vi.waitFor(() => expect(auth.getUser).toHaveBeenCalledTimes(2));
    notify('SIGNED_OUT', null);
    finish({ data: { user: session().user }, error: null });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(await firstValueFrom(adapter.session$)).toBeNull();
  });

  it('keeps recovery on focus and refresh but not on another login by the same person', async () => {
    const { adapter, notify } = provider();
    notify('PASSWORD_RECOVERY', session());
    notify('SIGNED_IN', session());
    expect(await adapter.isPasswordRecoveryActive()).toEqual({ ok: true, data: true });
    notify('TOKEN_REFRESHED', session('one', 'aal2'));
    expect(await adapter.isPasswordRecoveryActive()).toEqual({ ok: true, data: true });
    notify('SIGNED_IN', session('one', 'aal1', [], 'next'));
    expect(await adapter.isPasswordRecoveryActive()).toEqual({ ok: true, data: false });
  });

  it('checks a restored session despite the early SIGNED_IN event', async () => {
    const { adapter, notify, auth } = provider(session());
    const seen: string[] = [];
    const sub = adapter.session$.subscribe(s => { if (s) seen.push(s.user.id); });
    auth.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    notify('SIGNED_IN', session());
    notify('INITIAL_SESSION', session());
    await vi.waitFor(() => expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' }));
    expect(auth.getUser).toHaveBeenCalledOnce();
    expect(seen).toEqual([]);
    sub.unsubscribe();
  });

  it('verifies the old password without replacing an authenticated second factor', async () => {
    const { adapter, auth, verifier, notify } = provider();
    const verified = session('one', 'aal2', [factor]);
    auth.getUser.mockResolvedValue({ data: { user: verified.user }, error: null });
    await Promise.resolve();
    notify('SIGNED_IN', verified);
    const input = { currentPassword: 'before-change', newPassword: 'after-change' };
    verifier.signInWithPassword.mockResolvedValueOnce({ data: { session: null }, error: { status: 400 } });
    expect((await adapter.changePassword(input)).ok).toBe(false);
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(await adapter.changePassword(input)).toEqual({ ok: true, data: undefined });
    expect(verifier.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(auth.updateUser).toHaveBeenCalledOnce();
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect((await firstValueFrom(adapter.session$))?.pendingFactors).toBeUndefined();
    notify('SIGNED_IN', session('one', 'aal1', [factor]));
    expect(await adapter.changePassword(input)).toMatchObject({ ok: false, error: { reason: 'secondFactorRequired' } });
    expect(auth.updateUser).toHaveBeenCalledOnce();
  });
});

describe('account activity', () => {
  it('only projects display fields and sends no caller-selected identity', async () => {
    const { rpc, security } = provider();
    rpc.mockResolvedValue({ data: { ...snapshot,
      sessions: [{ ...current, user_agent: 'private' }],
    } });
    const result = await security.activity();
    expect(rpc).toHaveBeenCalledWith('account_security_snapshot');
    expect(result).toMatchObject({ ok: true, data: { sessions: [{ id: 'one' }] } });
    rpc.mockResolvedValue({ data: [{ at, method: 'phone', payload: 'private' }] });
    expect(await security.loginHistory()).toEqual({ ok: true, data: [{ at, method: 'phone' }] });
    expect(rpc).toHaveBeenLastCalledWith('account_login_history');
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it.each([
    { sessions: [] },
    { sessions: [current, { ...current, id: 'other' }] },
    { sessions: [current, { ...current, current: false }] },
    { sessions: [{ ...current, lastActiveAt: 'invalid' }] },
    { enforced: 'false' },
  ])('rejects an inconsistent projection %#', async patch => {
    const { security, rpc } = provider();
    rpc.mockResolvedValue({ data: { ...snapshot, ...patch } });
    expect(await security.activity()).toMatchObject({ ok: false });
  });

  it.each([
    { history: [{ at, method: 'untrusted' }] },
    { history: Array(11).fill({ at, method: 'email' }) },
  ])('rejects invalid login history %#', async ({ history }) => {
    const { security, rpc } = provider();
    rpc.mockResolvedValue({ data: history });
    expect((await security.loginHistory()).ok).toBe(false);
  });

  it.each([
    ['PT401', 'notSignedIn'], ['PT403', 'secondFactorRequired'],
    ['PGRST202', 'accountSecurityNotInstalled'], ['42883', 'accountSecurityNotInstalled'],
  ])('maps %s without returning the upstream message', async (code, reason) => {
    const { security, rpc } = provider();
    rpc.mockResolvedValue({ error: { code, message: 'private' } });
    const result = await security.activity();
    expect(result).toMatchObject({ ok: false, error: { reason } });
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('keeps the active session and checks the result of signing out others', async () => {
    const { adapter, notify, rpc, auth } = provider();
    await Promise.resolve();
    notify('SIGNED_IN', session());
    expect((await adapter.revokeSession('other')).ok).toBe(false);
    expect(auth.signOut).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: { ...snapshot,
      sessions: [current, { ...current, id: 'other', current: false }],
    } });
    expect((await adapter.revokeAllOtherSessions()).ok).toBe(false);
    expect((await adapter.revokeAllOtherSessions()).ok).toBe(true);
    expect(auth.signOut).toHaveBeenLastCalledWith({ scope: 'others' });
    expect((await firstValueFrom(adapter.session$))?.user.id).toBe('one');
    await adapter.signOut('local');
    expect(auth.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
    expect(await firstValueFrom(adapter.session$)).toBeNull();
    await adapter.signOut();
    expect(auth.signOut).toHaveBeenLastCalledWith({ scope: 'global' });
  });

  it('does not confirm revocation against the next signed-in account', async () => {
    const { adapter, notify, rpc } = provider();
    await Promise.resolve();
    notify('SIGNED_IN', session());
    rpc.mockImplementationOnce(async () => {
      notify('SIGNED_IN', session('two'));
      return { data: snapshot };
    });
    expect((await adapter.revokeAllOtherSessions()).ok).toBe(false);
  });

  it('discards a late initial lookup after sign-out or a different login', async () => {
    for (const next of [null, session('next')]) {
      const { adapter, auth, notify } = provider(session());
      let finish!: (value: unknown) => void;
      auth.getUser.mockReturnValue(new Promise(resolve => { finish = resolve; }));
      await Promise.resolve();
      expect(auth.getUser).toHaveBeenCalledOnce();
      notify(next ? 'SIGNED_IN' : 'SIGNED_OUT', next);
      finish({ data: { user: session().user } });
      await Promise.resolve();
      expect((await firstValueFrom(adapter.session$))?.user.id).toBe(next?.user.id);
      expect(auth.signOut).not.toHaveBeenCalled();
    }
  });
});

describe('authenticator and recovery', () => {
  it('routes verified users to the challenge until the provider returns aal2', () => {
    const pending = session('one', 'aal1', [factor]);
    expect(mapSession(pending).pendingFactors).toEqual([{ name: 'Primary', id: 'first' }]);
    expect(mapSession({ ...pending, access_token: '' }).pendingFactors).toHaveLength(1);
    expect(mapSession(session('one', 'aal2', [factor])).pendingFactors).toBeUndefined();
    expect(mapSession(session('one', 'aal1', [{ ...factor, status: 'unverified' }])).pendingFactors).toBeUndefined();
    expect(mapSession(session('one', 'aal1', [{ ...factor, factor_type: 'phone' }])).pendingFactors).toEqual([]);
  });

  it('refuses enrollment without request enforcement and does not leak setup errors', async () => {
    const { rpc, security, mfa } = provider();
    rpc.mockResolvedValueOnce({ data: { ...snapshot, enforced: false } });
    expect((await security.beginEnrollment('Primary')).ok).toBe(false);
    expect((await security.beginEnrollment(' ')).ok).toBe(false);
    expect(mfa.enroll).not.toHaveBeenCalled();
    mfa.enroll.mockRejectedValue(new Error('private'));
    const result = await security.beginEnrollment(' Primary ');
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('private');
    expect(mfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'Primary' });
  });

  it('requires a valid code and a confirmed assurance level', async () => {
    const { mfa, security } = provider();
    expect((await security.verify('first', '12-345')).ok).toBe(false);
    expect(mfa.challengeAndVerify).not.toHaveBeenCalled();
    mfa.challengeAndVerify.mockResolvedValue({ error: null });
    mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal1' } });
    expect((await security.verify('first', '012345')).ok).toBe(false);
    mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' } });
    expect((await security.verify('first', '012345')).ok).toBe(true);
    mfa.challengeAndVerify.mockResolvedValue({ error: { code: 'mfa_verification_failed' } });
    expect(await security.verify('first', '012345')).toMatchObject({
      ok: false, error: { reason: 'authenticatorCodeInvalid' },
    });
  });

  it('does not remove a factor whose verification response was lost', async () => {
    const { mfa, security } = provider();
    mfa.listFactors.mockResolvedValue({ data: { all: [factor, { ...factor, id: 'temp', status: 'unverified' }] } });
    await security.discardEnrollment('first');
    await security.discardEnrollment('missing');
    expect(mfa.unenroll).not.toHaveBeenCalled();
    await security.discardEnrollment('temp');
    expect(mfa.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: 'temp' });
  });

  it('refreshes credentials and checks factor removal', async () => {
    const { mfa, security, auth } = provider();
    mfa.listFactors.mockResolvedValueOnce({ data: { totp: [factor] } });
    expect((await security.remove('first')).ok).toBe(false);
    mfa.listFactors.mockResolvedValueOnce({ data: { totp: [] } });
    expect((await security.remove('first')).ok).toBe(true);
    expect(auth.refreshSession).toHaveBeenCalledTimes(2);
  });

  it('retries only global sign-out when the password changed before a connection failure', async () => {
    const { adapter, notify, auth } = provider();
    notify('PASSWORD_RECOVERY', session());
    auth.signOut.mockRejectedValueOnce(new Error('offline'));
    expect(await adapter.updatePassword('replacement')).toMatchObject({
      ok: false, error: { reason: 'passwordChangedSignOutFailed' },
    });
    expect((await adapter.updatePassword('replacement')).ok).toBe(false);
    expect((await adapter.signOut('global')).ok).toBe(true);
    expect(auth.updateUser).toHaveBeenCalledOnce();
    expect(auth.signOut).toHaveBeenCalledTimes(2);
  });

  it('requires the recovery event and the second factor, then ends all sessions', async () => {
    const { adapter, notify, auth } = provider();
    await Promise.resolve();
    notify('SIGNED_IN', session());
    expect((await adapter.updatePassword('replacement')).ok).toBe(false);
    notify('PASSWORD_RECOVERY', session('one', 'aal1', [factor]));
    expect((await adapter.updatePassword('replacement')).ok).toBe(false);
    expect(auth.updateUser).not.toHaveBeenCalled();
    notify('MFA_CHALLENGE_VERIFIED', session('one', 'aal2', [factor]));
    expect((await adapter.updatePassword('replacement')).ok).toBe(true);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'global' });
    expect(await adapter.isPasswordRecoveryActive()).toEqual({ ok: true, data: false });
    notify('PASSWORD_RECOVERY', session());
    notify('SIGNED_IN', session('two'));
    expect(await adapter.isPasswordRecoveryActive()).toEqual({ ok: true, data: false });
  });
});
