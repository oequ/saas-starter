import {
  type AuthClaims,
  type AuthFeatures,
  type AuthPort,
  type AuthSession,
  type AuthSessionDevice,
  type AuthUser,
  type EmailPasswordCredentials,
  type EmailOtpRequest,
  type EmailOtpVerification,
  type OrgContextClaim,
  type PendingEmailConfirmation,
  type PendingSignupEmailChange,
  type RegisterCredentials,
  type SignUpResult,
  portOk,
  type PortResult,
} from '@gorecore/ports';

import { MockAccountSecurity } from './mock-account-security';
import { mockErr } from './mock-port-error';
import { BehaviorSubject, type Observable } from 'rxjs';

import type { DemoWorkspaceMemberImpersonationInput } from '@gorecore/ports';
import {
  MOCK_AUTH_SESSION,
  MOCK_DEMO_EMAIL,
  MOCK_DEMO_PASSWORD,
  MOCK_SESSION_DEVICES,
} from './data/mock-data';

const DEMO_SIGNED_IN_STORAGE_KEY = 'gorecore-demo-signed-in';
const MOCK_PASSWORD_RECOVERY_KEY = 'gorecore-mock-password-recovery';
const MOCK_EMAIL_CONFIRMATION_OTP = '000000';
const DEMO_USER_DISPLAY_NAME_KEY = 'gorecore-demo-user-display-name';
const DEMO_IMPERSONATION_SESSION_KEY = 'gorecore-demo-impersonation-session';

function readStoredDisplayName(): string | null {
  if (typeof sessionStorage === 'undefined') {
    return null;
  }
  return sessionStorage.getItem(DEMO_USER_DISPLAY_NAME_KEY);
}

function writeStoredDisplayName(displayName: string | null): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }
  if (!displayName) {
    sessionStorage.removeItem(DEMO_USER_DISPLAY_NAME_KEY);
    return;
  }
  sessionStorage.setItem(DEMO_USER_DISPLAY_NAME_KEY, displayName);
}

function sessionWithStoredProfile(base: AuthSession): AuthSession {
  const storedName = readStoredDisplayName();
  if (!storedName) {
    return base;
  }
  return {
    ...base,
    user: { ...base.user, displayName: storedName },
  };
}

function readImpersonationSession(): AuthSession | null {
  if (typeof sessionStorage === 'undefined') {
    return null;
  }
  const raw = sessionStorage.getItem(DEMO_IMPERSONATION_SESSION_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

function setMockPasswordRecoveryFlag(email: string): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }
  sessionStorage.setItem(MOCK_PASSWORD_RECOVERY_KEY, email);
}

function readMockPasswordRecoveryFlag(): string | null {
  if (typeof sessionStorage === 'undefined') {
    return null;
  }
  return sessionStorage.getItem(MOCK_PASSWORD_RECOVERY_KEY);
}

function clearMockPasswordRecoveryFlag(): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }
  sessionStorage.removeItem(MOCK_PASSWORD_RECOVERY_KEY);
}

interface MockPendingSignup extends PendingEmailConfirmation {
  readonly password: string;
}

function writeImpersonationSession(session: AuthSession): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }
  sessionStorage.setItem(DEMO_IMPERSONATION_SESSION_KEY, JSON.stringify(session));
}

function clearImpersonationSession(): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }
  sessionStorage.removeItem(DEMO_IMPERSONATION_SESSION_KEY);
}

function readSignedInFlag(): boolean {
  if (typeof sessionStorage === 'undefined') {
    return false;
  }
  return sessionStorage.getItem(DEMO_SIGNED_IN_STORAGE_KEY) === '1';
}

function setSignedInFlag(signedIn: boolean): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }
  if (signedIn) {
    sessionStorage.setItem(DEMO_SIGNED_IN_STORAGE_KEY, '1');
  } else {
    sessionStorage.removeItem(DEMO_SIGNED_IN_STORAGE_KEY);
  }
}

function initialSession(): AuthSession | null {
  if (!readSignedInFlag()) {
    return null;
  }
  const impersonated = readImpersonationSession();
  const base = impersonated ?? MOCK_AUTH_SESSION;
  return sessionWithStoredProfile(base);
}

/** Preserve impersonated org role when mock org adapter re-selects the same workspace. */
export function orgClaimForOrganization(
  claims: AuthClaims,
  organizationId: string,
): OrgContextClaim {
  if (claims.org?.organizationId === organizationId) {
    return claims.org;
  }
  return { organizationId, role: 'owner' };
}

/** Plain AuthPort mock. */
export class MockAuthAdapter implements AuthPort {
  private pendingEmailOtp: { email: string; expiresAt: number } | null = null;
  private readonly emailOtpUsers = new Map<string, AuthSession>();
  private sessions = [...MOCK_SESSION_DEVICES];
  readonly accountSecurity = new MockAccountSecurity(
    () => this.sessionSubject.value?.user.id,
    () => this.sessions,
    id => {
      const session = this.sessionSubject.value;
      if (!session?.pendingFactors?.some(factor => factor.id === id)) return false;
      this.applySession({ user: session.user, claims: session.claims });
      return true;
    },
  );
  private zeroOrgsHook: (() => void) | null = null;
  private pendingSignup: MockPendingSignup | null = null;

  private readonly sessionSubject = new BehaviorSubject<AuthSession | null>(
    initialSession(),
  );

  readonly session$: Observable<AuthSession | null> =
    this.sessionSubject.asObservable();

  constructor(private readonly authFeatures: AuthFeatures | null) {}

  /** Demo signup/OTP: Org registers setZeroOrganizations without an Auth→Org import cycle. */
  bindZeroOrganizationsHook(hook: () => void): void {
    this.zeroOrgsHook = hook;
  }

  resetMockState(): void {
    this.accountSecurity.reset();
    clearImpersonationSession();
    setSignedInFlag(true);
    writeStoredDisplayName(null);
    this.pendingSignup = null;
    this.sessions = [...MOCK_SESSION_DEVICES];
    this.sessionSubject.next(MOCK_AUTH_SESSION);
  }

  async getClaims(): Promise<PortResult<AuthClaims | null>> {
    return portOk(this.sessionSubject.value?.claims ?? null);
  }

  async getVerifiedUser(): Promise<PortResult<AuthUser | null>> {
    return portOk(this.sessionSubject.value?.user ?? null);
  }

  /** Demo only: no mail is sent. The fixed code is never used by the Supabase adapter. */
  async requestEmailOtp(input: EmailOtpRequest): Promise<PortResult<void>> {
    const email = input.email.trim().toLowerCase();
    if (typeof input.createAccount !== 'boolean') return mockErr('VALIDATION', 'emailOtpFailed');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return mockErr('VALIDATION', 'invalidInviteEmail');
    }
    if (input.createAccount && (!input.acceptTerms || !input.acceptPrivacy || !input.legalDocumentVersions?.terms || !input.legalDocumentVersions?.privacy)) {
      return mockErr('VALIDATION', 'termsRequired');
    }
    if (this.pendingEmailOtp?.email === email && this.pendingEmailOtp.expiresAt > Date.now() + 9 * 60_000) {
      return mockErr('RATE_LIMITED', 'rateLimited');
    }
    const known = email === MOCK_DEMO_EMAIL || this.emailOtpUsers.has(email);
    this.pendingEmailOtp = input.createAccount || known
      ? { email, expiresAt: Date.now() + 10 * 60_000 }
      : null;
    return portOk(undefined);
  }

  async verifyEmailOtp(input: EmailOtpVerification): Promise<PortResult<AuthSession>> {
    const email = input.email.trim().toLowerCase();
    const pending = this.pendingEmailOtp;
    if (!pending || pending.email !== email || pending.expiresAt <= Date.now() || input.code.trim() !== MOCK_EMAIL_CONFIRMATION_OTP) {
      return mockErr('VALIDATION', 'emailOtpInvalid');
    }
    this.pendingEmailOtp = null;
    const known = email === MOCK_DEMO_EMAIL
      ? sessionWithStoredProfile(MOCK_AUTH_SESSION)
      : this.emailOtpUsers.get(email);
    const userId = known?.user.id ?? crypto.randomUUID();
    const session: AuthSession = known ?? {
      user: { id: userId, email, displayName: null },
      claims: { sub: userId, email, org: null },
    };
    this.emailOtpUsers.set(email, session);
    writeStoredDisplayName(session.user.displayName);
    const next = this.beginSignIn(session);
    if (!known) this.zeroOrgsHook?.();
    return portOk(next);
  }

  async signInWithPassword(
    credentials: EmailPasswordCredentials,
  ): Promise<PortResult<AuthSession>> {
    const email = credentials.email.trim().toLowerCase();
    const password = credentials.password;

    if (email !== MOCK_DEMO_EMAIL || password !== MOCK_DEMO_PASSWORD) {
      return mockErr('UNAUTHENTICATED', 'invalidCredentials');
    }

    return portOk(this.beginSignIn(sessionWithStoredProfile(MOCK_AUTH_SESSION)));
  }

  private beginSignIn(session: AuthSession): AuthSession {
    const next = this.accountSecurity.challenge(session);
    if (next.pendingFactors) {
      clearImpersonationSession();
      setSignedInFlag(false);
      this.sessionSubject.next(next);
    } else {
      this.applySession(next);
    }
    return next;
  }

  /** Demo-only — use via `DEMO_AUTH_EXTENSION`, not production `AuthPort`. */
  async impersonateWorkspaceMember(
    input: DemoWorkspaceMemberImpersonationInput,
  ): Promise<PortResult<AuthSession>> {
    const email = input.email.trim().toLowerCase();
    const displayName = input.displayName?.trim() || null;

    const session: AuthSession = {
      user: {
        id: input.userId,
        email,
        displayName,
      },
      claims: {
        sub: input.userId,
        email,
        org: {
          organizationId: input.organizationId,
          role: input.role,
        },
      },
    };

    setSignedInFlag(true);
    writeStoredDisplayName(displayName);
    writeImpersonationSession(session);
    this.sessionSubject.next(session);
    return portOk(session);
  }

  async signUpWithPassword(
    credentials: RegisterCredentials,
  ): Promise<PortResult<SignUpResult>> {
    const email = credentials.email.trim().toLowerCase();
    const password = credentials.password;

    if (!credentials.acceptTerms || !credentials.acceptPrivacy) {
      return mockErr('VALIDATION', 'termsRequired');
    }

    if (password.length < 8) {
      return mockErr('VALIDATION', 'passwordTooShort');
    }

    if (email === MOCK_DEMO_EMAIL) {
      return mockErr('VALIDATION', 'emailExists');
    }

    if (this.requireEmailConfirmation()) {
      const pending = { userId: crypto.randomUUID(), email, password };
      this.pendingSignup = pending;
      return portOk({
        kind: 'email_confirmation_required',
        pending: { userId: pending.userId, email: pending.email },
      });
    }

    clearImpersonationSession();

    const userId = crypto.randomUUID();
    const session: AuthSession = {
      user: {
        id: userId,
        email,
        displayName: null,
      },
      claims: {
        sub: userId,
        email,
        org: null,
      },
    };

    setSignedInFlag(true);
    this.sessions = [...MOCK_SESSION_DEVICES];
    this.sessionSubject.next(session);
    this.zeroOrgsHook?.();

    return portOk({ kind: 'authenticated', session });
  }

  async changePendingSignupEmail(
    input: PendingSignupEmailChange,
  ): Promise<PortResult<PendingEmailConfirmation>> {
    const pending = this.pendingSignup;
    const currentEmail = input.currentEmail.trim().toLowerCase();
    const newEmail = input.newEmail.trim().toLowerCase();
    if (
      !pending ||
      pending.userId !== input.userId ||
      pending.email !== currentEmail ||
      pending.password !== input.password
    ) {
      return mockErr('UNAUTHENTICATED', 'pendingEmailChangeUnauthorized');
    }
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(newEmail)) {
      return mockErr('VALIDATION', 'invalidInviteEmail');
    }
    if (newEmail === MOCK_DEMO_EMAIL) {
      return mockErr('CONFLICT', 'emailExists');
    }
    const updated = { ...pending, email: newEmail };
    this.pendingSignup = updated;
    return portOk({ userId: updated.userId, email: updated.email });
  }

  async verifyEmailConfirmationOtp(
    email: string,
    token: string,
  ): Promise<PortResult<AuthSession>> {
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedToken = token.trim();
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(trimmedEmail)) {
      return mockErr('VALIDATION', 'invalidInviteEmail');
    }
    if (!/^\d{6}$/.test(trimmedToken)) {
      return mockErr('VALIDATION', 'emailConfirmationOtpInvalid');
    }
    const pending = this.pendingSignup;
    if (
      !pending ||
      pending.email !== trimmedEmail ||
      trimmedToken !== MOCK_EMAIL_CONFIRMATION_OTP
    ) {
      return mockErr('VALIDATION', 'emailConfirmationOtpInvalid');
    }

    clearImpersonationSession();
    this.pendingSignup = null;

    const userId = crypto.randomUUID();
    const session: AuthSession = {
      user: {
        id: userId,
        email: trimmedEmail,
        displayName: null,
      },
      claims: {
        sub: userId,
        email: trimmedEmail,
        org: null,
      },
    };

    setSignedInFlag(true);
    this.sessions = [...MOCK_SESSION_DEVICES];
    this.sessionSubject.next(session);
    this.zeroOrgsHook?.();

    return portOk(session);
  }

  async resendEmailConfirmation(email: string): Promise<PortResult<void>> {
    const trimmed = email.trim().toLowerCase();
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(trimmed)) {
      return mockErr('VALIDATION', 'invalidInviteEmail');
    }
    if (this.requireEmailConfirmation()) {
      const pending = this.pendingSignup;
      if (!pending || pending.email !== trimmed) {
        return mockErr('VALIDATION', 'emailConfirmationUnavailable');
      }
    }
    return portOk(undefined);
  }

  async completeEmailConfirmationFromRedirect(): Promise<
    PortResult<AuthSession | null>
  > {
    return portOk(null);
  }

  async signOut(): Promise<PortResult<void>> {
    this.accountSecurity.endSession();
    this.pendingEmailOtp = null;
    clearImpersonationSession();
    setSignedInFlag(false);
    writeStoredDisplayName(null);
    clearMockPasswordRecoveryFlag();
    this.pendingSignup = null;
    this.sessionSubject.next(null);
    return portOk(undefined);
  }

  async requestPasswordReset(email: string): Promise<PortResult<void>> {
    const trimmed = email.trim().toLowerCase();
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(trimmed)) {
      return mockErr('VALIDATION', 'invalidInviteEmail');
    }
    setMockPasswordRecoveryFlag(trimmed);
    return portOk(undefined);
  }

  async updatePassword(newPassword: string): Promise<PortResult<void>> {
    if (newPassword.length < 8) {
      return mockErr('VALIDATION', 'passwordTooShort');
    }
    if (!readMockPasswordRecoveryFlag()) {
      return mockErr('UNAVAILABLE', 'passwordRecoveryInactive');
    }
    clearMockPasswordRecoveryFlag();
    await this.signOut();
    return portOk(undefined);
  }

  async changePassword(input: {
    currentPassword: string;
    newPassword: string;
  }): Promise<PortResult<void>> {
    const userResult = await this.getVerifiedUser();
    if (userResult.ok === false) {
      return { ok: false, error: userResult.error };
    }
    if (!userResult.data?.email) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }

    if (input.newPassword.length < 8) {
      return mockErr('VALIDATION', 'passwordTooShort');
    }
    if (input.newPassword === input.currentPassword) {
      return mockErr('VALIDATION', 'passwordUnchanged');
    }

    const reauth = await this.signInWithPassword({
      email: userResult.data.email,
      password: input.currentPassword,
    });
    if (reauth.ok === false) {
      return { ok: false, error: reauth.error };
    }

    return portOk(undefined);
  }

  async isPasswordRecoveryActive(): Promise<PortResult<boolean>> {
    return portOk(readMockPasswordRecoveryFlag() !== null);
  }

  async refreshSession(): Promise<PortResult<AuthSession | null>> {
    return portOk(this.sessionSubject.value);
  }

  async updateProfile(input: {
    displayName: string;
  }): Promise<PortResult<AuthUser>> {
    const current = this.sessionSubject.value;
    if (!current) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }

    const user: AuthUser = {
      ...current.user,
      displayName: input.displayName.trim(),
    };

    const next: AuthSession = { user, claims: current.claims };
    writeStoredDisplayName(user.displayName);
    this.applySession(next);
    return portOk(user);
  }

  async listActiveSessions(): Promise<
    PortResult<readonly AuthSessionDevice[]>
  > {
    if (!this.sessionSubject.value) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }
    return portOk(this.sessions);
  }

  async revokeSession(sessionId: string): Promise<PortResult<void>> {
    const current = this.sessions.find((s) => s.current);
    if (current?.id === sessionId) {
      return mockErr('VALIDATION', 'cannotRevokeCurrentSession');
    }
    this.sessions = this.sessions.filter((s) => s.id !== sessionId);
    return portOk(undefined);
  }

  async revokeAllOtherSessions(): Promise<PortResult<void>> {
    this.sessions = this.sessions.filter((s) => s.current);
    return portOk(undefined);
  }

  setSession(session: AuthSession | null): void {
    if (!session) {
      clearImpersonationSession();
      this.sessionSubject.next(null);
      setSignedInFlag(false);
      return;
    }
    this.applySession(session);
  }

  private requireEmailConfirmation(): boolean {
    return this.authFeatures?.requireEmailConfirmation === true;
  }

  private applySession(session: AuthSession): void {
    const isDemoOwner =
      session.user.id === MOCK_AUTH_SESSION.user.id &&
      session.user.email === MOCK_DEMO_EMAIL;

    if (isDemoOwner) {
      clearImpersonationSession();
    } else {
      writeImpersonationSession(session);
    }

    setSignedInFlag(true);
    this.sessionSubject.next(session);
  }
}

/** Factory-wired MockAuthAdapter; optionally shared as AUTH_PORT + DEMO_AUTH_EXTENSION. */
