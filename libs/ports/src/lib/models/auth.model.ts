import type { OrgRole } from './org.model';

export type UserId = string;

export interface AuthUser {
  readonly id: UserId;
  readonly email: string;
  readonly displayName: string | null;
}

/** Mirrors JWT `app_metadata.org` from the access-token hook (see full-stack ARCHITECTURE). */
export interface OrgContextClaim {
  readonly organizationId: string;
  readonly role: OrgRole;
}

export interface AuthClaims {
  readonly sub: UserId;
  readonly email?: string;
  readonly org: OrgContextClaim | null;
}

export interface AuthSession {
  readonly user: AuthUser;
  readonly claims: AuthClaims;
}

export interface EmailPasswordCredentials {
  readonly email: string;
  readonly password: string;
}

/** Explicit account-creation policy. Acceptance flags are caller declarations, not a consent ledger. */
export type EmailOtpRequest = { readonly email: string } & (
  | { readonly createAccount: false }
  | {
      readonly createAccount: true;
      readonly acceptTerms: boolean;
      readonly acceptPrivacy: boolean;
      readonly legalDocumentVersions: { readonly terms: string; readonly privacy: string };
    }
);

export interface EmailOtpVerification {
  readonly email: string;
  readonly code: string;
}

export interface RegisterCredentials {
  readonly email: string;
  readonly password: string;
  readonly acceptTerms: boolean;
  readonly acceptPrivacy: boolean;
  /** Versions displayed when the user gave consent; backend validates them as current. */
  readonly legalDocumentVersions: {
    readonly terms: string;
    readonly privacy: string;
  };
}

export interface PendingEmailConfirmation {
  readonly userId: UserId;
  readonly email: string;
}

export type SignUpResult =
  | {
      readonly kind: 'authenticated';
      readonly session: AuthSession;
    }
  | {
      readonly kind: 'email_confirmation_required';
      readonly pending: PendingEmailConfirmation;
    };

export interface PendingSignupEmailChange {
  readonly userId: UserId;
  readonly currentEmail: string;
  readonly newEmail: string;
  /** Re-authenticates the pending identity before its destination is changed. */
  readonly password: string;
}

/** Active sign-in session / device (account sessions screen). */
export interface AuthSessionDevice {
  readonly id: string;
  readonly deviceLabel: string;
  readonly browser: string;
  readonly location: string;
  readonly lastActiveAt: string;
  readonly current: boolean;
}
