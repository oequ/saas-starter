#!/usr/bin/env node
/**
 * Security smoke: consent and verified email must precede invitation claim or
 * first-workspace creation; destination selection remains backend-owned.
 *
 * Prerequisites: npm run db:start && npm run db:reset
 */
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

import { acceptCurrentLegalDocuments } from './lib/accept-current-legal-documents.mjs';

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

const status = readSupabaseStatus();
const url = (
  envValue('SUPABASE_URL') ||
  status.API_URL ||
  status.APIUrl ||
  'http://127.0.0.1:54321'
).replace(/\/$/, '');
const serviceRoleKey =
  envValue('SUPABASE_SERVICE_ROLE_KEY') ||
  status.SERVICE_ROLE_KEY ||
  status.service_role_key ||
  status.SECRET_KEY ||
  status.secret_key;
const anonKey =
  envValue('SUPABASE_ANON_KEY') ||
  status.ANON_KEY ||
  status.anon_key ||
  status.PUBLISHABLE_KEY ||
  status.publishable_key;

const stamp = Date.now();
const password = 'GorecoreOnboardingSmoke2026!';

function fail(message) {
  console.error(`security-onboarding-boundary-smoke: FAIL — ${message}`);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

async function createConfirmedUser(service, email) {
  const { data, error } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) {
    fail(`create user ${email}: ${error?.message ?? 'missing user'}`);
  }
  return data.user;
}

async function signIn(email) {
  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) fail(`sign in ${email}: ${error.message}`);
  return client;
}

async function main() {
  assert(serviceRoleKey, 'missing service role key');
  assert(anonKey, 'missing anon/publishable key');
  const service = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const ownerEmail = `onboarding-owner-${stamp}@local.invalid`;
  const inviteeEmail = `onboarding-invitee-${stamp}@local.invalid`;
  const standaloneEmail = `onboarding-standalone-${stamp}@local.invalid`;
  const blockedEmail = `onboarding-blocked-${stamp}@local.invalid`;

  await createConfirmedUser(service, ownerEmail);
  const owner = await signIn(ownerEmail);
  await acceptCurrentLegalDocuments(owner, fail);
  const { data: organization, error: createError } = await owner.rpc(
    'create_organization',
    {
      p_name: `Onboarding Smoke ${stamp}`,
      p_slug: `onboarding-${stamp}`,
    },
  );
  if (createError || !organization?.id) {
    fail(`create owner workspace: ${createError?.message ?? 'missing org'}`);
  }

  const inviteeUser = await createConfirmedUser(service, inviteeEmail);
  const { error: inviteError } = await owner.rpc('invite_organization_member', {
    p_organization_id: organization.id,
    p_email: inviteeEmail,
    p_role: 'member',
  });
  if (inviteError) fail(`create invitation: ${inviteError.message}`);

  const invitee = await signIn(inviteeEmail);
  const { data: prematureMembership, error: prematureReadError } = await service
    .from('organization_members')
    .select('user_id')
    .eq('organization_id', organization.id)
    .eq('user_id', inviteeUser.id)
    .maybeSingle();
  if (prematureReadError) {
    fail(`read premature membership: ${prematureReadError.message}`);
  }
  assert(prematureMembership == null, 'sign-in must not auto-claim an invitation');

  const { error: prematureResolveError } = await invitee.rpc(
    'resolve_onboarding_destination',
  );
  assert(
    prematureResolveError != null,
    'destination resolution must reject missing legal evidence',
  );

  await acceptCurrentLegalDocuments(invitee, fail);
  const { data: destination, error: destinationError } = await invitee.rpc(
    'resolve_onboarding_destination',
  );
  if (destinationError) fail(`resolve invitation: ${destinationError.message}`);
  assert(destination?.kind === 'invitation', 'backend must select invitation');

  const { data: claimed, error: claimError } = await invitee.rpc(
    'claim_onboarding_invitation',
    { p_invitation_id: destination.invitation_id },
  );
  if (claimError || claimed?.id !== organization.id) {
    fail(`claim invitation: ${claimError?.message ?? 'wrong organization'}`);
  }

  await createConfirmedUser(service, standaloneEmail);
  const standalone = await signIn(standaloneEmail);
  await acceptCurrentLegalDocuments(standalone, fail);
  const { data: standaloneDestination, error: standaloneError } =
    await standalone.rpc('resolve_onboarding_destination');
  if (standaloneError) fail(`resolve standalone: ${standaloneError.message}`);
  assert(
    standaloneDestination?.kind === 'workspace_required',
    'workspace must be offered only without membership or invitation',
  );

  await createConfirmedUser(service, blockedEmail);
  const blocked = await signIn(blockedEmail);
  const { error: blockedCreateError } = await blocked.rpc(
    'create_organization',
    { p_name: 'Blocked workspace', p_slug: `blocked-${stamp}` },
  );
  assert(
    blockedCreateError != null,
    'workspace creation must reject missing legal evidence',
  );

  console.log(
    'security-onboarding-boundary-smoke: OK — no auto-claim; consent gates resolve/claim/create; backend selects destination',
  );
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
