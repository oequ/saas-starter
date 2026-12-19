#!/usr/bin/env node
/**
 * Security smoke: billing return_url must reject foreign origins (open redirect).
 *
 * Hits billing-yookassa-checkout before ЮKassa work.
 * Prerequisites: npm run db:start && npm run db:reset (+ Edge healthy).
 *
 * Must match supabase/functions/_shared/return-url.ts:
 * - With ALLOWED_REDIRECT_ORIGINS unset: only localhost / 127.0.0.1
 * - https://evil.example is always rejected in that mode
 */
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

function readSupabaseStatus() {
  try {
    const out = execSync('npx supabase status -o json', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(out);
  } catch {
    return {};
  }
}

function envValue(key) {
  const raw = process.env[key];
  if (raw == null) return '';
  return raw.trim().replace(/^["']|["']$/g, '');
}

const status = readSupabaseStatus();
const url = (
  envValue('SUPABASE_URL') ||
  status.API_URL ||
  status.APIUrl ||
  'http://127.0.0.1:54321'
)
  .replace('://localhost', '://127.0.0.1')
  .replace(/\/$/, '');
const anonKey =
  envValue('SUPABASE_ANON_KEY') ||
  status.ANON_KEY ||
  status.anon_key ||
  status.PUBLISHABLE_KEY ||
  status.publishable_key;
const serviceRoleKey =
  envValue('SUPABASE_SERVICE_ROLE_KEY') ||
  status.SERVICE_ROLE_KEY ||
  status.service_role_key ||
  status.SECRET_KEY ||
  status.secret_key;

if (!anonKey || !serviceRoleKey) {
  throw new Error('Provide Supabase test keys or start local Supabase.');
}
const stamp = Date.now();
const EMAIL = `return-url-smoke-${stamp}@local.invalid`;
const PASSWORD = 'GorecoreSecuritySmoke2026!';
const ORG_ID = '00000000-0000-4000-8000-000000000001';
const FN = 'billing-yookassa-checkout';

function fail(message) {
  console.error(`security-return-url-allowlist-smoke: FAIL — ${message}`);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

async function invoke(fnName, accessToken, body) {
  const res = await fetch(`${url}/functions/v1/${fnName}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text };
}

async function main() {
  const service = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: created, error: createError } =
    await service.auth.admin.createUser({
      email: EMAIL,
      password: PASSWORD,
      email_confirm: true,
    });
  if (createError || !created.user) {
    fail(`createUser: ${createError?.message ?? 'no user'}`);
  }

  const userClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: signedIn, error: signInError } =
    await userClient.auth.signInWithPassword({
      email: EMAIL,
      password: PASSWORD,
    });
  if (signInError || !signedIn.session?.access_token) {
    fail(`signIn: ${signInError?.message ?? 'no session'}`);
  }
  const token = signedIn.session.access_token;

  const evil = 'https://evil.example/phish';
  const local = 'http://localhost:4300/workspace/settings/billing?yookassa=return';

  const bad = await invoke(FN, token, {
    organization_id: ORG_ID,
    kind: 'plan',
    plan_id: 'pro',
    return_url: evil,
  });
  assert(
    bad.status === 400,
    `${FN} evil return_url expected HTTP 400, got ${bad.status}: ${bad.text}`,
  );
  assert(
    String(bad.json?.error ?? '').includes('return_url origin not allowed'),
    `${FN} evil return_url expected allowlist error, got: ${bad.text}`,
  );

  const localRes = await invoke(FN, token, {
    organization_id: ORG_ID,
    kind: 'plan',
    plan_id: 'pro',
    return_url: local,
  });
  assert(
    !String(localRes.json?.error ?? '').includes(
      'return_url origin not allowed',
    ),
    `${FN} localhost return_url must pass allowlist (got ${localRes.status}: ${localRes.text})`,
  );

  console.log(
    'security-return-url-allowlist-smoke: OK — yookassa-checkout rejects foreign origins',
  );
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
