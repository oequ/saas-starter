#!/usr/bin/env node
/**
 * Security smoke: a pending signup can change email only with its password;
 * the identity stays unconfirmed until the fresh OTP is verified.
 *
 * Prerequisites: npm run db:start && npm run db:reset
 */
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

function readSupabaseStatus() {
  try {
    return JSON.parse(
      execSync('npx supabase status -o json', {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return {};
  }
}

function envValue(key) {
  return String(process.env[key] ?? '')
    .trim()
    .replace(/^["']|["']$/g, '');
}

function fail(message) {
  console.error(`security-pending-email-change-smoke: FAIL — ${message}`);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

async function confirmationCode(mailpitUrl, email) {
  const list = await fetch(`${mailpitUrl}/api/v1/messages`).then((response) =>
    response.json(),
  );
  const message = list.messages?.find((candidate) =>
    candidate.To?.some((recipient) => recipient.Address === email),
  );
  if (!message?.ID) fail(`confirmation message not found for ${email}`);
  const detail = await fetch(`${mailpitUrl}/api/v1/message/${message.ID}`).then(
    (response) => response.json(),
  );
  const code = /<strong>(\d{6})<\/strong>/.exec(detail.HTML)?.[1];
  if (!code) fail(`confirmation code not found for ${email}`);
  return code;
}

async function main() {
  const status = readSupabaseStatus();
  const url = (
    envValue('SUPABASE_URL') ||
    status.API_URL ||
    'http://127.0.0.1:54321'
  ).replace(/\/$/, '');
  const anonKey =
    envValue('SUPABASE_ANON_KEY') ||
    status.ANON_KEY ||
    status.PUBLISHABLE_KEY;
  const serviceRoleKey =
    envValue('SUPABASE_SERVICE_ROLE_KEY') ||
    status.SERVICE_ROLE_KEY ||
    status.SECRET_KEY;
  const mailpitUrl = (
    envValue('SUPABASE_MAILPIT_URL') ||
    status.MAILPIT_URL ||
    status.INBUCKET_URL ||
    'http://127.0.0.1:54324'
  ).replace(/\/$/, '');
  assert(anonKey, 'missing anon/publishable key');
  assert(serviceRoleKey, 'missing service role key');

  const auth = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const service = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const stamp = Date.now();
  const currentEmail = `pending-before-${stamp}@local.invalid`;
  const newEmail = `pending-after-${stamp}@local.invalid`;
  const forbiddenEmail = `pending-forbidden-${stamp}@local.invalid`;
  const password = 'GorecorePendingEmailSmoke2026!';

  const versions = await auth.rpc('get_current_legal_document_versions');
  if (versions.error) fail(`legal versions: ${versions.error.message}`);
  const signup = await auth.auth.signUp({
    email: currentEmail,
    password,
    options: {
      emailRedirectTo: `http://localhost:4201/auth/confirm-email?email=${encodeURIComponent(currentEmail)}`,
      data: { gorecore_legal_acceptance: versions.data },
    },
  });
  if (signup.error || !signup.data.user || signup.data.session) {
    fail(`pending signup: ${signup.error?.message ?? 'unexpected session'}`);
  }
  const userId = signup.data.user.id;

  const wrongPassword = await auth.functions.invoke(
    'auth-change-pending-email',
    {
      body: {
        user_id: userId,
        current_email: currentEmail,
        new_email: newEmail,
        password: 'WrongPendingEmailSmoke2026!',
      },
    },
  );
  assert(wrongPassword.error, 'wrong password must be rejected');
  const afterRejected = await service.auth.admin.getUserById(userId);
  assert(
    afterRejected.data.user?.email === currentEmail,
    'rejected change must preserve the original email',
  );

  const changed = await auth.functions.invoke('auth-change-pending-email', {
    body: {
      user_id: userId,
      current_email: currentEmail,
      new_email: newEmail,
      password,
      redirect_to: `http://localhost:4201/auth/confirm-email?email=${encodeURIComponent(newEmail)}`,
    },
  });
  if (changed.error || changed.data?.email !== newEmail) {
    fail(`change pending email: ${changed.error?.message ?? 'wrong response'}`);
  }
  const updated = await service.auth.admin.getUserById(userId);
  assert(updated.data.user?.email === newEmail, 'new email must be stored');
  assert(
    updated.data.user?.email_confirmed_at == null,
    'email change must not confirm the identity',
  );

  const oldOtp = await confirmationCode(mailpitUrl, currentEmail);
  const oldConfirmation = await auth.auth.verifyOtp({
    email: currentEmail,
    token: oldOtp,
    type: 'signup',
  });
  assert(oldConfirmation.error, 'old destination OTP must be rejected');

  const newOtp = await confirmationCode(mailpitUrl, newEmail);
  const newConfirmation = await auth.auth.verifyOtp({
    email: newEmail,
    token: newOtp,
    type: 'signup',
  });
  assert(
    newConfirmation.data.session?.user.email === newEmail,
    'fresh OTP must confirm the corrected email',
  );

  const confirmedChange = await auth.functions.invoke(
    'auth-change-pending-email',
    {
      body: {
        user_id: userId,
        current_email: newEmail,
        new_email: forbiddenEmail,
        password,
      },
    },
  );
  assert(confirmedChange.error, 'confirmed identity must be rejected');
  const afterConfirmedAttempt = await service.auth.admin.getUserById(userId);
  assert(
    afterConfirmedAttempt.data.user?.email === newEmail,
    'confirmed identity email must remain unchanged',
  );

  console.log(
    'security-pending-email-change-smoke: OK — password gate, unconfirmed update, fresh OTP, old OTP rejection, confirmed-user rejection',
  );
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
