import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

// Use the project's existing TypeScript transforms and path aliases, without another test framework.
let server, SupabaseAuthAdapter, MockAuthAdapter, safeReturnUrl;
before(async () => {
  server = await createServer({
    mode: 'demo',
    configFile: 'apps/web/vite.config.ts',
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  });
  ({ SupabaseAuthAdapter } = await server.ssrLoadModule('/@fs/' + process.cwd().replaceAll('\\', '/') + '/libs/data-access-supabase/src/lib/supabase-auth.adapter.ts'));
  ({ MockAuthAdapter } = await server.ssrLoadModule('/@fs/' + process.cwd().replaceAll('\\', '/') + '/libs/adapters-mock/src/lib/mock-auth.adapter.ts'));
  ({ safeReturnUrl } = await server.ssrLoadModule('/src/lib/safe-return-url.ts'));
});
after(async () => { await server?.close(); });

const email = 'person@example.test';
const request = { email, createAccount: true, acceptTerms: true, acceptPrivacy: true, legalDocumentVersions: { terms: "2026-08-31", privacy: "2026-08-31" } };
const session = {
  user: { id: '1f78e33e-e250-49ef-a1eb-daf514327a25', email, app_metadata: {}, user_metadata: {} },
  access_token: 'synthetic-access', refresh_token: 'synthetic-refresh',
};

async function adapter(overrides = {}) {
  const calls = [];
  const client = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getClaims: async () => ({ data: { claims: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithOtp: async (input) => { calls.push(['request', input]); return { error: null }; },
      verifyOtp: async (input) => { calls.push(['verify', input]); return { data: { session }, error: null }; },
      ...overrides,
    },
    rpc: async (name) => { calls.push(['rpc', name]); return { error: null }; },
  };
  const instance = new SupabaseAuthAdapter({ getClient: () => client }, null);
  await new Promise((resolve) => setImmediate(resolve));
  return { instance, calls };
}

test('request declares creation policy, trims email and does not issue a session', async () => {
  const { instance, calls } = await adapter();
  assert.equal((await instance.requestEmailOtp({ ...request, email: ` ${email} ` })).ok, true);
  assert.deepEqual(calls, [['request', { email, options: { shouldCreateUser: true, data: { gorecore_legal_acceptance: { ...request.legalDocumentVersions, method: 'otp' } } } }]]);
  assert.deepEqual(await instance.getClaims(), { ok: true, data: null });
});

test('existing-only request explicitly disables account creation', async () => {
  const { instance, calls } = await adapter();
  assert.equal((await instance.requestEmailOtp({ email, createAccount: false })).ok, true);
  assert.equal(calls[0][1].options.shouldCreateUser, false);
});

test('untyped caller cannot accidentally enable signup by omitting creation policy', async () => {
  const { instance, calls } = await adapter();
  assert.equal((await instance.requestEmailOtp({ email })).ok, false);
  assert.equal(calls.length, 0);
});

test('account creation requires both caller acceptance declarations', async () => {
  const { instance, calls } = await adapter();
  for (const flags of [
    { acceptTerms: false }, { acceptPrivacy: false },
    { legalDocumentVersions: undefined },
    { legalDocumentVersions: { terms: '', privacy: '2026-08-31' } },
  ]) {
    assert.equal((await instance.requestEmailOtp({ ...request, ...flags })).error.reason, 'termsRequired');
  }
  assert.equal(calls.length, 0);
});

test('invalid email and incomplete code never reach SDK', async () => {
  const { instance, calls } = await adapter();
  assert.equal((await instance.requestEmailOtp({ ...request, email: 'bad address@example.test' })).ok, false);
  assert.equal((await instance.verifyEmailOtp({ email, code: '12345' })).error.reason, 'emailOtpInvalid');
  assert.equal((await instance.verifyEmailOtp({ email: 'bad', code: '123456' })).ok, false);
  assert.equal(calls.length, 0);
});

test('email OTP establishes the existing server identity, with no invented org role', async () => {
  const { instance, calls } = await adapter();
  const result = await instance.verifyEmailOtp({ email, code: ' 123456 ' });
  assert.equal(result.ok, true);
  assert.equal(result.data.user.id, session.user.id);
  assert.equal(result.data.claims.org, null);
  assert.deepEqual(calls, [['verify', { email, token: '123456', type: 'email' }]]);
});

test('password-signup confirmation keeps its distinct signup verification type', async () => {
  const { instance, calls } = await adapter();
  assert.equal((await instance.verifyEmailConfirmationOtp(email, '123456')).ok, true);
  assert.equal(calls[0][1].type, 'signup');
});

test('empty verification result is rejected', async () => {
  const { instance } = await adapter({ verifyOtp: async () => ({ data: { session: null }, error: null }) });
  assert.equal((await instance.verifyEmailOtp({ email, code: '123456' })).error.reason, 'emailOtpInvalid');
});

test('wrong or expired OTP has actionable neutral feedback', async () => {
  const { instance } = await adapter({ verifyOtp: async () => ({ data: {}, error: { status: 403, code: 'otp_expired', message: 'secret 123456' } }) });
  const result = await instance.verifyEmailOtp({ email, code: '123456' });
  assert.equal(result.error.reason, 'emailOtpInvalid');
  assert.equal(JSON.stringify(result).includes('123456'), false);
});

test('rate limits remain rate limits rather than invalid-code errors', async () => {
  const { instance } = await adapter({ verifyOtp: async () => ({ data: {}, error: { status: 429, message: 'rate limit' } }) });
  assert.equal((await instance.verifyEmailOtp({ email, code: '123456' })).error.code, 'RATE_LIMITED');
});

test('request account eligibility responses match success for both creation policies', async () => {
  for (const input of [request, { email, createAccount: false }]) {
    const successful = await adapter();
    const expected = await successful.instance.requestEmailOtp(input);
    for (const code of ['user_banned', 'user_not_found', 'signup_disabled', 'otp_disabled']) {
      const { instance } = await adapter({ signInWithOtp: async () => ({ error: { status: 400, code, message: `private ${email}` } }) });
      const result = await instance.requestEmailOtp(input);
      assert.deepEqual(result, expected);
      assert.deepEqual(await instance.getClaims(), { ok: true, data: null });
      assert.equal(JSON.stringify(result).includes(email), false);
    }
  }
});

test('existing-only unknown-account response remains neutral', async () => {
  const { instance } = await adapter({ signInWithOtp: async () => ({ error: { status: 422, code: 'otp_disabled', message: 'Signups not allowed for otp' } }) });
  assert.deepEqual(await instance.requestEmailOtp({ email, createAccount: false }), { ok: true, data: undefined });
});

test('transport failure and service 503 are retryable, without raw exceptions', async () => {
  for (const fn of [async () => { throw new Error('sensitive'); }, async () => ({ error: { status: 503, message: 'sensitive' } })]) {
    const { instance } = await adapter({ signInWithOtp: fn, verifyOtp: fn });
    for (const result of [await instance.requestEmailOtp(request), await instance.verifyEmailOtp({ email, code: '123456' })]) {
      assert.equal(result.error.code, 'UNAVAILABLE');
      assert.equal(JSON.stringify(result).includes('sensitive'), false);
    }
  }
});

test('unconfigured Supabase never falls back to demo authentication', async () => {
  const instance = new SupabaseAuthAdapter({ getClient: () => null }, null);
  assert.equal((await instance.requestEmailOtp(request)).error.code, 'UNAVAILABLE');
  assert.equal((await instance.verifyEmailOtp({ email, code: '000000' })).error.code, 'UNAVAILABLE');
});

test('demo rejects unsolicited, wrong and replayed codes; known demo identity is stable', async () => {
  const instance = new MockAuthAdapter(null);
  const input = { email: 'demo@example.com', code: '000000' };
  assert.equal((await instance.verifyEmailOtp(input)).ok, false);
  assert.equal((await instance.requestEmailOtp({ ...request, email: input.email })).ok, true);
  assert.equal((await instance.verifyEmailOtp({ ...input, code: '111111' })).ok, false);
  const result = await instance.verifyEmailOtp(input);
  assert.equal(result.ok, true);
  assert.equal((await instance.verifyEmailOtp(input)).ok, false);
  const passwordResult = await instance.signInWithPassword({ email: input.email, password: 'GorecoreDemo2026!' });
  assert.equal(passwordResult.data.user.id, result.data.user.id);
});

test('demo creates a no-org account only after code verification and reuses its id', async () => {
  const instance = new MockAuthAdapter(null);
  let count = 0;
  instance.bindZeroOrganizationsHook(() => count++);
  await instance.requestEmailOtp(request);
  assert.equal(count, 0);
  const first = await instance.verifyEmailOtp({ email, code: '000000' });
  assert.equal(first.data.claims.org, null);
  assert.equal(count, 1);
  await instance.signOut();
  await instance.requestEmailOtp(request);
  const second = await instance.verifyEmailOtp({ email, code: '000000' });
  assert.equal(first.data.user.id, second.data.user.id);
  assert.equal(count, 1);
});

test('return URL keeps internal targets and rejects URL-parser origin escapes', () => {
  assert.equal(safeReturnUrl('/account/profile?tab=1'), '/account/profile?tab=1');
  for (const url of ['https://outside.example', '//outside.example', '/\\outside.example', '/\n/outside.example', null]) {
    assert.equal(safeReturnUrl(url), '/workspace');
  }
});
