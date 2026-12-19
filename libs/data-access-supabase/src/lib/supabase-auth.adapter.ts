import { type AuthClaims, type AuthPort, type AuthSession, type AuthSessionDevice, type AuthUser, type EmailPasswordCredentials, type OrgContextClaim, type PendingEmailConfirmation, type PendingSignupEmailChange, type RegisterCredentials, type SignUpResult, portErr, portOk, type PortErrorCode, type PortResult } from '@gorecore/ports';
import type { Session } from '@supabase/supabase-js';
import type { EmailOtpRequest, EmailOtpVerification } from '@gorecore/ports';
import { BehaviorSubject, type Observable } from 'rxjs';

import { type SupabaseConfig } from './supabase-config';
import { SupabaseClientService } from './supabase-client.service';
import {
  mapSession,
  mapUser,
  orgClaimFromJwt,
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
  private orgOverride: OrgContextClaim | null | undefined;
  private unsubscribeAuth?: () => void;
  private passwordRecoveryActive = false;

  private readonly sessionSubject = new BehaviorSubject<AuthSession | null>(
    null,
  );

  readonly session$: Observable<AuthSession | null> =
    this.sessionSubject.asObservable();

  constructor(
    private readonly supabase: SupabaseClientService,
    private readonly config: SupabaseConfig | null,
  ) {
    const client = this.supabase.getClient();
    if (!client) {
      return;
    }

    void client.auth
      .getSession()
      .then(async ({ data }) => {
        if (data.session) {
          const { data: userData, error: userError } =
            await client.auth.getUser();
          if (userError || !userData.user) {
            await client.auth.signOut();
            this.orgOverride = undefined;
            this.sessionSubject.next(null);
            return;
          }
        }
        this.applySupabaseSession(data.session);
      })
      .catch((err) => {
        console.error('Failed to load initial session:', err);
        this.sessionSubject.next(null);
      });

    const listener = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        this.passwordRecoveryActive = true;
      }
      this.applySupabaseSession(session);
    });
    this.unsubscribeAuth = () => listener.data.subscription.unsubscribe();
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
      user: current.user,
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
    if (!session?.user) {
      this.orgOverride = undefined;
      this.sessionSubject.next(null);
      return;
    }
    const override =
      this.orgOverride !== undefined ? this.orgOverride : undefined;
    const mapped = mapSession(
      session,
      override !== undefined ? override : orgClaimFromJwt(session.user),
    );
    this.sessionSubject.next(mapped);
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

  async signOut(): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { error } = await client.auth.signOut();
    if (error) {
      return supabaseErrFromAuth(error);
    }
    this.orgOverride = undefined;
    this.passwordRecoveryActive = false;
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

    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      return supabaseErrFromAuth(error);
    }

    this.passwordRecoveryActive = false;
    const { error: signOutError } = await client.auth.signOut();
    if (signOutError) {
      return supabaseErrFromAuth(signOutError);
    }
    this.orgOverride = undefined;
    this.sessionSubject.next(null);
    return portOk(undefined);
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

    const orgBefore =
      this.orgOverride !== undefined
        ? this.orgOverride
        : (this.sessionSubject.value?.claims.org ?? null);

    const reauth = await this.signInWithPassword({
      email: userResult.data.email,
      password: currentPassword,
    });
    if (reauth.ok === false) {
      return { ok: false, error: reauth.error };
    }

    if (orgBefore) {
      this.orgOverride = orgBefore;
      const current = this.sessionSubject.value;
      if (current) {
        this.sessionSubject.next({
          user: current.user,
          claims: { ...current.claims, org: orgBefore },
        });
      }
    }

    const { error } = await client.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      return supabaseErrFromAuth(error);
    }

    const { data: sessionData, error: sessionError } =
      await client.auth.getSession();
    if (sessionError) {
      return supabaseErrFromAuth(sessionError);
    }
    this.applySupabaseSession(sessionData.session);
    if (orgBefore) {
      this.orgOverride = orgBefore;
      const current = this.sessionSubject.value;
      if (current) {
        this.sessionSubject.next({
          user: current.user,
          claims: { ...current.claims, org: orgBefore },
        });
      }
    }

    return portOk(undefined);
  }

  async isPasswordRecoveryActive(): Promise<PortResult<boolean>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    if (this.passwordRecoveryActive) {
      return portOk(true);
    }

    if (typeof globalThis.location !== 'undefined') {
      const hash = globalThis.location.hash;
      if (hash.includes('type=recovery')) {
        const { data, error } = await client.auth.getSession();
        if (error) {
          return supabaseErrFromAuth(error);
        }
        if (data.session) {
          this.passwordRecoveryActive = true;
          this.applySupabaseSession(data.session);
          return portOk(true);
        }
      }
    }

    return portOk(false);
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
    if (!data.session) {
      this.sessionSubject.next(null);
      return portOk(null);
    }
    const session = mapSession(
      data.session,
      this.orgOverride !== undefined ? this.orgOverride : undefined,
    );
    this.sessionSubject.next(session);
    return portOk(session);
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
      this.sessionSubject.next({ user, claims: current.claims });
    }
    return portOk(user);
  }

  async listActiveSessions(): Promise<
    PortResult<readonly AuthSessionDevice[]>
  > {
    const current = this.sessionSubject.value;
    if (!current) {
      return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
    }
    return portOk([
      {
        id: 'current',
        deviceLabel: 'This browser',
        browser: 'Web',
        location: 'Local',
        lastActiveAt: new Date().toISOString(),
        current: true,
      },
    ]);
  }

  async revokeSession(_sessionId: string): Promise<PortResult<void>> {
    return supabaseErr('UNAVAILABLE', 'sessionRevokeNotSupported');
  }

  async revokeAllOtherSessions(): Promise<PortResult<void>> {
    return supabaseErr('UNAVAILABLE', 'sessionRevokeNotSupported');
  }
}
