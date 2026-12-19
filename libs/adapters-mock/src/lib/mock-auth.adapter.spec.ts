import { MockAuthAdapter } from './mock-auth.adapter';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe('MockAuthAdapter pending email confirmation', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', new MemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('changes an unconfirmed destination only after password verification', async () => {
    const auth = new MockAuthAdapter({ requireEmailConfirmation: true });
    const signup = await auth.signUpWithPassword({
      email: 'mistake@example.com',
      password: 'password-123',
      acceptTerms: true,
      acceptPrivacy: true,
      legalDocumentVersions: { terms: '1.0', privacy: '1.0' },
    });
    expect(signup).toMatchObject({
      ok: true,
      data: { kind: 'email_confirmation_required' },
    });
    if (!signup.ok || signup.data.kind !== 'email_confirmation_required') {
      throw new Error('Expected pending signup');
    }

    const rejected = await auth.changePendingSignupEmail({
      userId: signup.data.pending.userId,
      currentEmail: signup.data.pending.email,
      newEmail: 'correct@example.com',
      password: 'wrong-password',
    });
    expect(rejected).toMatchObject({
      ok: false,
      error: { reason: 'pendingEmailChangeUnauthorized' },
    });

    const changed = await auth.changePendingSignupEmail({
      userId: signup.data.pending.userId,
      currentEmail: signup.data.pending.email,
      newEmail: 'correct@example.com',
      password: 'password-123',
    });
    expect(changed).toEqual({
      ok: true,
      data: {
        userId: signup.data.pending.userId,
        email: 'correct@example.com',
      },
    });

    await expect(
      auth.verifyEmailConfirmationOtp('mistake@example.com', '000000'),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      auth.verifyEmailConfirmationOtp('correct@example.com', '000000'),
    ).resolves.toMatchObject({ ok: true });
  });
});
