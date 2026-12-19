import {
  handleCors,
  jsonResponse,
} from '../_shared/cors.ts';
import {
  createServiceClient,
  createUserClient,
} from '../_shared/supabase-clients.ts';

interface ChangePendingEmailBody {
  user_id?: string;
  current_email?: string;
  new_email?: string;
  password?: string;
  redirect_to?: string;
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeEmail(value: string | undefined): string {
  return value?.trim().toLowerCase() ?? '';
}

function validConfirmationRedirect(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (
      url.pathname !== '/auth/confirm-email' ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

function reasonForAdminError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes('already') || normalized.includes('registered')) {
    return 'emailExists';
  }
  if (normalized.includes('rate')) {
    return 'rateLimited';
  }
  return 'pendingEmailChangeFailed';
}

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, reason: 'methodNotAllowed' }, 405, req);
  }

  try {
    const body = (await req.json()) as ChangePendingEmailBody;
    const userId = body.user_id?.trim() ?? '';
    const currentEmail = normalizeEmail(body.current_email);
    const newEmail = normalizeEmail(body.new_email);
    const password = body.password ?? '';
    const redirectTo = validConfirmationRedirect(body.redirect_to);

    if (
      !UUID_PATTERN.test(userId) ||
      !EMAIL_PATTERN.test(currentEmail) ||
      !EMAIL_PATTERN.test(newEmail) ||
      currentEmail === newEmail ||
      password.length < 8
    ) {
      return jsonResponse(
        { ok: false, reason: 'pendingEmailChangeInvalid' },
        400,
        req,
      );
    }

    // GoTrue returns email_not_confirmed only after checking valid credentials.
    // Keep all other failures generic to avoid turning this endpoint into an
    // account-enumeration surface.
    const verifier = createUserClient(req);
    const credentialCheck = await verifier.auth.signInWithPassword({
      email: currentEmail,
      password,
    });
    if (
      !credentialCheck.error ||
      credentialCheck.error.code !== 'email_not_confirmed'
    ) {
      if (credentialCheck.data.session) {
        await verifier.auth.signOut();
      }
      return jsonResponse(
        { ok: false, reason: 'pendingEmailChangeUnauthorized' },
        401,
        req,
      );
    }

    const admin = createServiceClient();
    const { data: existing, error: readError } =
      await admin.auth.admin.getUserById(userId);
    if (
      readError ||
      !existing.user ||
      existing.user.email?.toLowerCase() !== currentEmail ||
      existing.user.email_confirmed_at
    ) {
      return jsonResponse(
        { ok: false, reason: 'pendingEmailChangeUnauthorized' },
        401,
        req,
      );
    }

    const { error: updateError } = await admin.auth.admin.updateUserById(
      userId,
      { email: newEmail },
    );
    if (updateError) {
      const reason = reasonForAdminError(updateError.message);
      return jsonResponse(
        { ok: false, reason },
        reason === 'emailExists' ? 409 : reason === 'rateLimited' ? 429 : 503,
        req,
      );
    }

    const { error: resendError } = await admin.auth.resend({
      type: 'signup',
      email: newEmail,
      ...(redirectTo ? { options: { emailRedirectTo: redirectTo } } : {}),
    });
    if (resendError) {
      const rollback = await admin.auth.admin.updateUserById(userId, {
        email: currentEmail,
      });
      if (rollback.error) {
        console.error('Pending email rollback failed', rollback.error.message);
      }
      const reason = reasonForAdminError(resendError.message);
      return jsonResponse(
        { ok: false, reason },
        reason === 'rateLimited' ? 429 : 503,
        req,
      );
    }

    return jsonResponse({ ok: true, email: newEmail }, 200, req);
  } catch (error) {
    console.error(
      'Pending email change failed',
      error instanceof Error ? error.message : 'unknown error',
    );
    return jsonResponse(
      { ok: false, reason: 'pendingEmailChangeFailed' },
      500,
      req,
    );
  }
});
