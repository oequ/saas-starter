import {
  portErrorReason,
  type PortErrorCode,
  type PortResult,
} from '@gorecore/ports';
import type { AuthError, PostgrestError } from '@supabase/supabase-js';

export function supabaseErr<T>(
  code: PortErrorCode,
  reason: string,
  params?: Record<string, unknown>,
): PortResult<T> {
  return { ok: false, error: portErrorReason(code, reason, params) };
}

export function supabaseErrFromAuth<T>(error: AuthError): PortResult<T> {
  const code = mapAuthErrorCode(error);
  const reason = mapAuthErrorReason(error);
  return {
    ok: false,
    error: portErrorReason(code, reason, undefined, error.message),
  };
}

/** OTP responses never expose provider messages, email addresses or codes. */
export function supabaseEmailOtpError<T>(
  error: AuthError,
  operation: 'request' | 'verify',
): PortResult<T> {
  if (error.status === 429 || error.code === 'over_email_send_rate_limit' || error.code === 'over_request_rate_limit') {
    return supabaseErr('RATE_LIMITED', 'rateLimited');
  }
  if (!error.status || error.status >= 500) {
    return supabaseErr('UNAVAILABLE', 'emailOtpUnavailable');
  }
  if (operation === 'verify' && (error.code === 'otp_expired' || error.status === 400 || error.status === 403)) {
    return supabaseErr('VALIDATION', 'emailOtpInvalid');
  }
  // Same response for absent, banned and otherwise ineligible accounts.
  return supabaseErr('VALIDATION', 'emailOtpFailed');
}

export function supabaseErrFromPostgrest<T>(
  error: PostgrestError,
): PortResult<T> {
  const code: PortErrorCode =
    error.code === 'PGRST116'
      ? 'NOT_FOUND'
      : error.code === '42501'
        ? 'FORBIDDEN'
        : 'UNKNOWN';
  return {
    ok: false,
    error: portErrorReason(code, 'supabaseQueryFailed', { message: error.message }),
  };
}

function mapAuthErrorCode(error: AuthError): PortErrorCode {
  const status = error.status ?? 0;
  if (status === 400 || error.code === 'validation_failed') {
    return 'VALIDATION';
  }
  if (status === 401) {
    return 'UNAUTHENTICATED';
  }
  if (status === 403) {
    return 'FORBIDDEN';
  }
  if (status === 422) {
    return 'VALIDATION';
  }
  if (status === 429) {
    return 'RATE_LIMITED';
  }
  return 'UNKNOWN';
}

function mapAuthErrorReason(error: AuthError): string {
  const message = error.message.toLowerCase();
  if (message.includes('invalid login credentials')) {
    return 'invalidCredentials';
  }
  if (message.includes('already registered')) {
    return 'emailExists';
  }
  if (
    message.includes('rate limit') ||
    message.includes('over_email_send_rate_limit') ||
    error.status === 429
  ) {
    return 'rateLimited';
  }
  if (
    message.includes('password') &&
    (message.includes('weak') ||
      message.includes('short') ||
      message.includes('at least'))
  ) {
    return 'passwordTooShort';
  }
  return 'authFailed';
}
