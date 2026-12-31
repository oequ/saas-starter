import { type AuthClaims, type AuthPort, type AuthSession, type AuthSessionDevice, type AuthUser, type EmailPasswordCredentials, type OrgContextClaim, type PendingEmailConfirmation, type PendingSignupEmailChange, type RegisterCredentials, type SignUpResult, portErr, portOk, type PortErrorCode, type PortResult } from '@gorecore/ports';
import type { Session } from '@supabase/supabase-js';
import type { EmailOtpRequest, EmailOtpVerification } from '@gorecore/ports';
import { BehaviorSubject, type Observable } from 'rxjs';

import { SupabaseAccountSecurity } from './supabase-account-security';
import { type SupabaseConfig } from './supabase-config';
import { SupabaseClientService } from './supabase-client.service';
import {
  mapSession,
  sessionIdentity,
  mapUser,
} from './supabase-session.mapper';
import { supabaseErr, supabaseErrFromAuth, supabaseEmailOtpError } from './supabase-port-error';

function pendingEmailChangeErrorCode(reason: string): PortErrorCode {
  if (reason === 'pendingEmailChangeUnauthorized') {
    return 'UNAUTHENTICATED';
  }
  if (reason === 'emailExists') {
    return 'CONFLICT';
  }
  if (reason === 'rateLimited') {
    return 'RATE_LIMITED';
  }
  if (reason === 'pendingEmailChangeInvalid') {
    return 'VALIDATION';
  }
  return 'UNAVAILABLE';
}

/** Plain AuthPort adapter. */
export class SupabaseAuthAdapter implements AuthPort {
  readonly accountSecurity: SupabaseAccountSecurity;
  private orgOverride: OrgContextClaim | null | undefined;
  private unsubscribeAuth?: () => void;
  private readonly initialized: Promise<void> = Promise.resolve();
  private recoverySession: string | null = null;

  private readonly sessionSubject = new BehaviorSubject<AuthSession | null>(
    null,
  );

  readonly session$: Observable<AuthSession | null> =
    this.sessionSubject.asObservable();

  constructor(
    private readonly supabase: SupabaseClientService,
    private readonly config: SupabaseConfig | null,
  ) {
    this.accountSecurity = new SupabaseAccountSecurity(supabase);
    const client = this.supabase.getClient();
    if (!client) {
      return;
    }

    // The SDK announces a restored SIGNED_IN before getSession resolves.
    // Buffer this notification until getUser validates the persisted identity.
    let initializing = true;
    let announced: Session | undefined;
    let checking: Session | undefined;
    let retryIdentity: string | null = null;
    let generation = 0;
    const identity = (value: Session) => sessionIdentity(value) ?? value.access_token;
    // A visibility event can replay a cached login after a transient getUser
    // failure. Wait outside the SDK callback and discard superseded results.
    const recheck = async (value: Session, revision: number) => {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (revision !== generation) return;
      try {
        const { data, error } = await client.auth.getUser(value.access_token);
        if (revision !== generation || error || data.user?.id !== value.user.id) return;
        retryIdentity = null;
        this.applySupabaseSession({ ...value, user: data.user });
      } catch {
        // Keep the session unpublished until a later verification succeeds.
      }
    };
    this.initialized = client.auth.getSession().then(async ({ data }) => {
      if (!initializing) return;
      checking = announced ?? data.session ?? undefined;
      if (checking) {
        const { data: userData, error } = await client.auth.getUser(checking.access_token);
        if (!initializing) return;
        if (error || !userData.user || userData.user.id !== checking.user.id) {
          retryIdentity = identity(checking);
          if (error?.status === 401 || error?.status === 403) {
            await client.auth.signOut({ scope: 'local' });
            if (!initializing) return;
          }
          this.applySupabaseSession(null);
        } else {
          this.applySupabaseSession({ ...checking, user: userData.user });
        }
      } else {
        this.applySupabaseSession(null);
      }
      initializing = false;
    }).catch(() => {
      if (initializing) {
        const failed = checking ?? announced;
        retryIdentity = failed ? identity(failed) : null;
        this.applySupabaseSession(null);
      }
      initializing = false;
    }).then(() => new Promise<void>(resolve => {
      // The SDK schedules its URL callback after saving the recovered session.
      setTimeout(resolve, 0);
    }));

    const listener = client.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      if (initializing && event === 'SIGNED_IN' && session) {
        if (!checking) {
          announced = session;
          return;
        }
        if (checking.access_token === session.access_token) return;
      }
      initializing = false;
      generation++;
      if (event === 'PASSWORD_RECOVERY') this.recoverySession = sessionIdentity(session);
      if (session && event === 'SIGNED_IN' && identity(session) === retryIdentity) {
        void recheck(session, generation);
        return;
      }
      retryIdentity = null;
      this.applySupabaseSession(session);
    });
    this.unsubscribeAuth = () => {
      generation++;
      initializing = false;
      listener.data.subscription.unsubscribe();
    };
  }

  dispose(): void {
    this.unsubscribeAuth?.();
    this.unsubscribeAuth = undefined;
    this.sessionSubject.complete();
  }

  /** Persists active workspace for JWT hook (`custom_access_token_hook`). */
  async persistActiveOrgSlug(slug: string | null): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { error } = await client.auth.updateUser({
      data: { active_org_slug: slug ?? '' },
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }
    const refreshed = await this.refreshSession();
    if (refreshed.ok === false) {
      return portErr<void>(refreshed.error);
    }
    return portOk(undefined);
  }

  /** Used by `SupabaseOrgAdapter` to sync workspace context until JWT hook lands. */
  setSessionClaims(org: OrgContextClaim | null): void {
    const current = this.sessionSubject.value;
    if (!current) {
      return;
    }
    const prev = current.claims.org;
    if (
      prev?.organizationId === org?.organizationId &&
      prev?.role === org?.role
    ) {
      return;
    }
    this.orgOverride = org;
    this.sessionSubject.next({
      ...current,
      claims: { ...current.claims, org },
    });
  }

  private requireEmailConfirmation(): boolean {
    return this.config?.requireEmailConfirmation === true;
  }

  private signUpRedirectOptions(
    email?: string,
  ): { emailRedirectTo: string } | undefined {
    if (typeof globalThis.location === 'undefined') {
      return undefined;
    }
    const redirect = new URL('/auth/confirm-email', globalThis.location.origin);
    if (email) {
      redirect.searchParams.set('email', email.trim().toLowerCase());
    }
    return {
      emailRedirectTo: redirect.toString(),
    };
  }

  private async establishSessionFromSupabase(
    session: Session,
  ): Promise<PortResult<AuthSession>> {
    this.orgOverride = null;
    const mapped = mapSession(session, null);
    this.sessionSubject.next(mapped);
    return portOk(mapped);
  }

  private applySupabaseSession(session: Session | null): void {
    if (this.recoverySession && this.recoverySession !== sessionIdentity(session)) {
      this.recoverySession = null;
    }
    if (!session?.user) {
      this.orgOverride = undefined;
      this.sessionSubject.next(null);
      return;
    }
    if (this.sessionSubject.value?.user.id !== session.user.id) {
      this.orgOverride = undefined;
    }
    this.sessionSubject.next(mapSession(session, this.orgOverride));
  }

  async getClaims(): Promise<PortResult<AuthClaims | null>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.auth.getClaims();
    if (error) {
      return supabaseErrFromAuth(error);
    }
    if (!data?.claims) {
      return portOk(null);
    }
    const claims = data.claims as Record<string, unknown>;
    const sub = typeof claims['sub'] === 'string' ? claims['sub'] : null;
    if (!sub) {
      return portOk(this.sessionSubject.value?.claims ?? null);
    }
    const email =
      typeof claims['email'] === 'string'
        ? claims['email']
        : this.sessionSubject.value?.claims.email;
    const org =
      this.orgOverride !== undefined
        ? this.orgOverride
        : (this.sessionSubject.value?.claims.org ?? null);
    return portOk({ sub, email, org });
  }

  async getVerifiedUser(): Promise<PortResult<AuthUser | null>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.auth.getUser();
    if (error) {
      return supabaseErrFromAuth(error);
    }
    if (!data.user) {
      return portOk(null);
    }
    return portOk(mapUser(data.user));
  }

  async requestEmailOtp(input: EmailOtpRequest): Promise<PortResult<void>> {
    const email = input.email.trim();
    if (typeof input.createAccount !== 'boolean') {
      return supabaseErr('VALIDATION', 'emailOtpFailed');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return supabaseErr('VALIDATION', 'invalidInviteEmail');
    }
    if (input.createAccount && (!input.acceptTerms || !input.acceptPrivacy || !input.legalDocumentVersions?.terms || !input.legalDocumentVersions?.privacy)) {
      return supabaseErr('VALIDATION', 'termsRequired');
    }
    const client = this.supabase.getClient();
    if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    try {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: input.createAccount ? {
          shouldCreateUser: true,
          data: { gorecore_legal_acceptance: {
            terms: input.legalDocumentVersions.terms,
            privacy: input.legalDocumentVersions.privacy,
            method: 'otp',
          } },
        } : { shouldCreateUser: false },
      });
      if (error && ['otp_disabled', 'signup_disabled', 'user_not_found', 'user_banned'].includes(error.code ?? '')) {
        // Account eligibility is not disclosed by this port, regardless of creation policy.
        return portOk(undefined);
      }
      if (error) return supabaseEmailOtpError(error, 'request');
      // A successful request is not an authenticated session.
      return portOk(undefined);
    } catch {
      return supabaseErr('UNAVAILABLE', 'emailOtpUnavailable');
    }
  }

  async verifyEmailOtp(input: EmailOtpVerification): Promise<PortResult<AuthSession>> {
    const email = input.email.trim();
    const token = input.code.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return supabaseErr('VALIDATION', 'invalidInviteEmail');
    }
    if (!/^\d{6}$/.test(token)) {
      return supabaseErr('VALIDATION', 'emailOtpInvalid');
    }
    const client = this.supabase.getClient();
    if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    try {
      const { data, error } = await client.auth.verifyOtp({ email, token, type: 'email' });
      if (error) return supabaseEmailOtpError(error, 'verify');
      if (!data.session) return supabaseErr('VALIDATION', 'emailOtpInvalid');
      return await this.establishSessionFromSupabase(data.session);
    } catch {
      return supabaseErr('UNAVAILABLE', 'emailOtpUnavailable');
    }
  }

  async signInWithPassword(
    credentials: EmailPasswordCredentials,
  ): Promise<PortResult<AuthSession>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.auth.signInWithPassword({
      email: credentials.email.trim(),
      password: credentials.password,
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }
    if (!data.session) {
      return supabaseErr('UNKNOWN', 'authFailed');
    }
    this.orgOverride = undefined;
    const session = mapSession(data.session);
    this.sessionSubject.next(session);
    return portOk(session);
  }

  async signUpWithPassword(
    credentials: RegisterCredentials,
  ): Promise<PortResult<SignUpResult>> {
    if (!credentials.acceptTerms || !credentials.acceptPrivacy) {
      return supabaseErr('VALIDATION', 'termsRequired');
    }
    if (credentials.password.length < 8) {
      return supabaseErr('VALIDATION', 'passwordTooShort');
    }
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const email = credentials.email.trim();
    const requireConfirm = this.requireEmailConfirmation();
    const redirectOptions = this.signUpRedirectOptions(email);
    const { data, error } = await client.auth.signUp({
      email,
      password: credentials.password,
      options: {
        ...redirectOptions,
        data: {
          gorecore_legal_acceptance: {
            terms: credentials.legalDocumentVersions.terms,
            privacy: credentials.legalDocumentVersions.privacy,
          },
        },
      },
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }
    if (!data.session) {
      // GoTrue returns no session when email confirmations are enabled.
      // Prefer the confirm-email flow over opaque authFailed when the user
      // was created but not yet confirmed (also covers config drift).
      const awaitingConfirmation =
        requireConfirm ||
        (data.user != null && data.user.email_confirmed_at == null);
      if (awaitingConfirmation) {
        if (data.user) {
          return portOk({
            kind: 'email_confirmation_required',
            pending: { userId: data.user.id, email },
          });
        }
        return supabaseErr('VALIDATION', 'emailConfirmationRequired');
      }
      return supabaseErr('UNKNOWN', 'authFailed');
    }
    const established = await this.establishSessionFromSupabase(data.session);
    if (!established.ok) {
      return portErr<SignUpResult>(established.error);
    }
    return portOk({ kind: 'authenticated', session: established.data });
  }

  async changePendingSignupEmail(
    input: PendingSignupEmailChange,
  ): Promise<PortResult<PendingEmailConfirmation>> {
    const currentEmail = input.currentEmail.trim().toLowerCase();
    const newEmail = input.newEmail.trim().toLowerCase();
    if (
      !input.userId ||
      !/^[^@]+@[^@]+\.[^@]+$/.test(currentEmail) ||
      !/^[^@]+@[^@]+\.[^@]+$/.test(newEmail) ||
      currentEmail === newEmail ||
      input.password.length < 8
    ) {
      return supabaseErr('VALIDATION', 'pendingEmailChangeInvalid');
    }
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.functions.invoke(
      'auth-change-pending-email',
      {
        body: {
          user_id: input.userId,
          current_email: currentEmail,
          new_email: newEmail,
          password: input.password,
          redirect_to: this.signUpRedirectOptions(newEmail)?.emailRedirectTo,
        },
      },
    );
    const payload = data as
      | { ok?: boolean; email?: string; reason?: string }
      | null;
    if (error || !payload?.ok || payload.email !== newEmail) {
      const reason = payload?.reason ?? 'pendingEmailChangeFailed';
      return supabaseErr(pendingEmailChangeErrorCode(reason), reason);
    }
    return portOk({ userId: input.userId, email: newEmail });
  }

  async verifyEmailConfirmationOtp(
    email: string,
    token: string,
  ): Promise<PortResult<AuthSession>> {
    const trimmedEmail = email.trim();
    const trimmedToken = token.trim();
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(trimmedEmail)) {
      return supabaseErr('VALIDATION', 'invalidInviteEmail');
    }
    if (!/^\d{6}$/.test(trimmedToken)) {
      return supabaseErr('VALIDATION', 'emailConfirmationOtpInvalid');
    }
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.auth.verifyOtp({
      email: trimmedEmail,
      token: trimmedToken,
      type: 'signup',
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }
    if (!data.session) {
      return supabaseErr('VALIDATION', 'emailConfirmationOtpInvalid');
    }
    return this.establishSessionFromSupabase(data.session);
  }

  async resendEmailConfirmation(email: string): Promise<PortResult<void>> {
    const trimmed = email.trim();
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(trimmed)) {
      return supabaseErr('VALIDATION', 'invalidInviteEmail');
    }
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { error } = await client.auth.resend({
      type: 'signup',
      email: trimmed,
      options: this.signUpRedirectOptions(trimmed),
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }
    return portOk(undefined);
  }

  async completeEmailConfirmationFromRedirect(): Promise<
    PortResult<AuthSession | null>
  > {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    if (typeof globalThis.location !== 'undefined') {
      const hash = globalThis.location.hash;
      const search = globalThis.location.search;
      const redirectParams = new URLSearchParams(
        hash.startsWith('#') ? hash.slice(1) : hash,
      );
      const searchParams = new URLSearchParams(search);
      const redirectError =
        redirectParams.get('error_code') ??
        redirectParams.get('error') ??
        searchParams.get('error_code') ??
        searchParams.get('error');
      if (redirectError) {
        const cleanedSearch = new URLSearchParams(search);
        cleanedSearch.delete('error');
        cleanedSearch.delete('error_code');
        cleanedSearch.delete('error_description');
        const query = cleanedSearch.toString();
        globalThis.history.replaceState(
          null,
          '',
          globalThis.location.pathname + (query ? `?${query}` : ''),
        );
        return supabaseErr('VALIDATION', 'emailConfirmationLinkExpired');
      }
      const hasConfirmationTokens =
        hash.includes('access_token') ||
        hash.includes('type=signup') ||
        hash.includes('type=email') ||
        search.includes('code=');
      if (!hasConfirmationTokens) {
        return portOk(null);
      }
    }

    const { data, error } = await client.auth.getSession();
    if (error) {
      return supabaseErrFromAuth(error);
    }
    if (!data.session) {
      return portOk(null);
    }

    if (typeof globalThis.location !== 'undefined' && globalThis.location.hash) {
      globalThis.history.replaceState(
        null,
        '',
        globalThis.location.pathname + globalThis.location.search,
      );
    }

    return this.establishSessionFromSupabase(data.session);
  }

  async signOut(scope: 'local' | 'global' = 'global'): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    try {
      const { error } = await client.auth.signOut({ scope });
      if (error) return supabaseErrFromAuth(error);
    } catch {
      return supabaseErr('UNAVAILABLE', 'signOutFailed');
    }
    this.orgOverride = undefined;
    this.recoverySession = null;
    this.sessionSubject.next(null);
    return portOk(undefined);
  }

  async requestPasswordReset(email: string): Promise<PortResult<void>> {
    const trimmed = email.trim();
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(trimmed)) {
      return supabaseErr('VALIDATION', 'invalidInviteEmail');
    }

    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    if (typeof globalThis.location === 'undefined') {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const redirectTo = `${globalThis.location.origin}/auth/reset-password`;
    const { error } = await client.auth.resetPasswordForEmail(trimmed, {
      redirectTo,
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }
    return portOk(undefined);
  }

  async updatePassword(newPassword: string): Promise<PortResult<void>> {
    if (newPassword.length < 8) {
      return supabaseErr('VALIDATION', 'passwordTooShort');
    }

    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    if (!this.recoverySession || !this.sessionSubject.value) {
      return supabaseErr('UNAUTHENTICATED', 'passwordRecoveryInactive');
    }
    if (this.sessionSubject.value.pendingFactors) {
      return supabaseErr('FORBIDDEN', 'secondFactorRequired');
    }
    const actor = this.sessionSubject.value.user.id;
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      return supabaseErrFromAuth(error);
    }

    this.recoverySession = null;
    // The password has changed. A subsequent logout failure must never prompt
    // the browser to submit the password a second time.
    if (this.sessionSubject.value?.user.id !== actor) {
      return supabaseErr('UNAVAILABLE', 'passwordChangedSignOutFailed');
    }
    const signedOut = await this.signOut('global');
    return signedOut.ok ? signedOut : supabaseErr('UNAVAILABLE', 'passwordChangedSignOutFailed');
  }

  async changePassword(input: {
    currentPassword: string;
    newPassword: string;
  }): Promise<PortResult<void>> {
    const currentPassword = input.currentPassword;
    const newPassword = input.newPassword;

    if (newPassword.length < 8) {
      return supabaseErr('VALIDATION', 'passwordTooShort');
    }
    if (newPassword === currentPassword) {
      return supabaseErr('VALIDATION', 'passwordUnchanged');
    }

    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const userResult = await this.getVerifiedUser();
    if (userResult.ok === false) {
      return { ok: false, error: userResult.error };
    }
    if (!userResult.data?.email) {
      return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
    }

    const actor = userResult.data.id;
    const active = this.sessionSubject.value;
    if (active?.user.id !== actor) return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
    if (active.pendingFactors) return supabaseErr('FORBIDDEN', 'secondFactorRequired');
    if (!currentPassword) return supabaseErr('VALIDATION', 'invalidCredentials');

    // Servers without mandatory current_password checks may silently ignore it.
    // Verify in disposable memory and close that session before changing anything.
    const verifier = this.supabase.passwordVerifier();
    if (!verifier) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    try {
      const check = await verifier.signInWithPassword({ email: userResult.data.email, password: currentPassword });
      if (check.error) return supabaseErrFromAuth(check.error);
      if (!check.data.session) return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
      const closed = await verifier.signOut({ scope: 'local' });
      if (closed.error) return supabaseErr('UNAVAILABLE', 'signOutFailed');
      if (check.data.session.user.id !== actor || this.sessionSubject.value?.user.id !== actor) {
        return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
      }
      if (this.sessionSubject.value?.pendingFactors) return supabaseErr('FORBIDDEN', 'secondFactorRequired');
      const { error } = await client.auth.updateUser({ password: newPassword, current_password: currentPassword });
      return error ? supabaseErrFromAuth(error) : portOk(undefined);
    } catch {
      return supabaseErr('UNAVAILABLE', 'accountSecurityUnavailable');
    }
  }

  async isPasswordRecoveryActive(): Promise<PortResult<boolean>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    // Only the SDK's recovery event can start this flow. A URL fragment
    // alone says nothing about the identity or validity of the session.
    await this.initialized;
    return portOk(!!this.recoverySession && !!this.sessionSubject.value);
  }

  async refreshSession(): Promise<PortResult<AuthSession | null>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.auth.refreshSession();
    if (error) {
      return supabaseErrFromAuth(error);
    }
    this.applySupabaseSession(data.session);
    return portOk(this.sessionSubject.value);
  }

  async updateProfile(input: {
    displayName: string;
  }): Promise<PortResult<AuthUser>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const displayName = input.displayName.trim();
    const { data, error } = await client.auth.updateUser({
      data: { display_name: displayName },
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }
    if (!data.user) {
      return supabaseErr('UNKNOWN', 'authFailed');
    }
    const user = mapUser(data.user);
    const current = this.sessionSubject.value;
    if (current) {
      this.sessionSubject.next({ ...current, user });
    }
    return portOk(user);
  }

  async listActiveSessions(): Promise<
    PortResult<readonly AuthSessionDevice[]>
  > {
    if (!this.sessionSubject.value) return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
    const result = await this.accountSecurity.activity();
    return result.ok ? portOk(result.data.sessions) : result;
  }

  async revokeSession(_sessionId: string): Promise<PortResult<void>> {
    return supabaseErr('UNAVAILABLE', 'sessionRevokeNotSupported');
  }

  async revokeAllOtherSessions(): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client || !this.sessionSubject.value) return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
    const actor = this.sessionSubject.value.user.id;
    const { error } = await client.auth.signOut({ scope: 'others' });
    if (error) return supabaseErr('UNAVAILABLE', 'sessionRevokeFailed');
    // The SDK treats some missing sessions as a successful logout. Confirm using
    // the same user's server snapshot before reporting success.
    const result = await this.listActiveSessions();
    if (!result.ok) return result;
    return this.sessionSubject.value?.user.id === actor && result.data.length === 1 && result.data[0].current
      ? portOk(undefined)
      : supabaseErr('CONFLICT', 'sessionRevokeFailed');
  }
}
