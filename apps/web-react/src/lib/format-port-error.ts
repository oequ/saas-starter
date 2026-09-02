import type { PortError } from '@oequ/ports';

const REASON_COPY: Record<string, string> = {
  notSignedIn: 'Sign in to continue.',
  invalidCredentials: 'Invalid email or password.',
  termsRequired: 'You must accept the Terms of Service and Privacy Policy.',
  passwordTooShort: 'Password must be at least 8 characters.',
  emailExists: 'An account with this email already exists.',
  orgNotFound: 'Organization not found.',
  invalidInviteEmail: 'Enter a valid email address.',
  inviteConflict: 'This email is already a member or has a pending invite.',
  seatsExhausted: 'No seats available. Upgrade your plan.',
  memberNotFound: 'Member not found.',
  invitationNotFound: 'Invitation not found or already revoked.',
  ownerCannotRemove: 'The workspace owner cannot be removed.',
  workspaceNameInvalid: 'Name must be between 2 and 64 characters.',
  workspaceSlugInvalid:
    'Slug must be 2–48 characters: lowercase letters, numbers, and hyphens.',
  workspaceSlugTaken: 'This workspace URL is already taken.',
  emailConfirmationRequired:
    'Check your email to confirm your account before signing in.',
  emailConfirmationOtpInvalid:
    'That confirmation code is invalid or has expired.',
  rateLimited: 'Too many attempts. Wait a moment and try again.',
  authFailed: 'Authentication failed. Try again.',
  forbidden: 'You do not have permission to perform this action.',
};

const CODE_COPY: Record<string, string> = {
  UNAUTHENTICATED: 'Sign in to continue.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  NOT_FOUND: 'The requested resource was not found.',
  VALIDATION: 'Check the form and try again.',
  CONFLICT: 'This action conflicts with existing data.',
  SEATS_EXHAUSTED: 'No seats available on your plan.',
  RATE_LIMITED: 'You have reached a usage limit for your plan.',
  UNAVAILABLE: 'The service is temporarily unavailable. Try again shortly.',
  UNKNOWN: 'Something went wrong. Please try again.',
};

export function formatPortError(error: PortError): string {
  if (error.reason && REASON_COPY[error.reason]) {
    return REASON_COPY[error.reason];
  }
  if (CODE_COPY[error.code]) {
    return CODE_COPY[error.code];
  }
  return error.message.trim() || error.code;
}
