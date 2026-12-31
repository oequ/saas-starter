import { firstValueFrom } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { MOCK_DEMO_EMAIL, MOCK_DEMO_PASSWORD } from './data/mock-data';
import { MockAuthAdapter } from './mock-auth.adapter';

const credentials = { email: MOCK_DEMO_EMAIL, password: MOCK_DEMO_PASSWORD };

describe('demo account security', () => {
  it('uses the enrolled device on the next sign-in without storing a code on the session', async () => {
    const auth = new MockAuthAdapter(null);
    auth.resetMockState();
    const service = auth.accountSecurity;
    const pending = await service.beginEnrollment('Primary');
    if (!pending.ok || !('demoCode' in pending.data)) throw new Error('Expected demo enrollment');
    const { id, demoCode } = pending.data;
    expect((await service.verify(id, demoCode)).ok).toBe(true);
    expect((await service.beginEnrollment(' Primary ')).ok).toBe(false);
    await auth.signOut();
    const signin = await auth.signInWithPassword(credentials);
    if (!signin.ok) throw new Error('Expected demo challenge');
    expect(signin.data.pendingFactors).toEqual([{ id, name: 'Primary' }]);
    expect((await service.verify(id, 'wrong')).ok).toBe(false);
    expect((await firstValueFrom(auth.session$))?.pendingFactors).toHaveLength(1);
    expect((await service.verify(id, demoCode)).ok).toBe(true);
    expect((await firstValueFrom(auth.session$))?.pendingFactors).toBeUndefined();
    expect((await service.verify(id, demoCode)).ok).toBe(false);
    await service.remove(id);
    expect(await service.factors()).toEqual({ ok: true, data: [] });
  });

  it('discards an unfinished setup on local sign-out', async () => {
    const auth = new MockAuthAdapter(null);
    auth.resetMockState();
    const service = auth.accountSecurity;
    const pending = await service.beginEnrollment('Primary');
    if (!pending.ok || !('demoCode' in pending.data)) throw new Error('Expected demo enrollment');
    await auth.signOut();
    expect((await service.activity()).ok).toBe(false);
    expect((await service.loginHistory()).ok).toBe(false);
    await auth.signInWithPassword(credentials);
    expect((await service.verify(pending.data.id, pending.data.demoCode)).ok).toBe(false);
  });
});
