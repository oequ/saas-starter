import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { createServer } from 'vite';

// Deliberately refuses the default Core stack and remote endpoints.
const workdir = 'tmp/email-otp-runtime';
const config = await readFile(`${workdir}/supabase/config.toml`, 'utf8');
if (!config.includes('project_id = "gorecore-email-otp-test"') || !config.includes('port = 46121')) {
  throw new Error('Prepare the isolated email OTP fixture described in docs/EMAIL_OTP.md first.');
}
if (!config.includes('otp_expiry = 10') || !config.includes('max_frequency = "2s"')) throw new Error('Unexpected timing in disposable fixture.');
const raw = execFileSync(process.execPath, ['node_modules/supabase/dist/supabase.js', 'status', '--workdir', workdir, '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const status = JSON.parse(raw);
const url = status.API_URL;
if (url !== 'http://127.0.0.1:46121' && url !== 'http://localhost:46121') throw new Error('Unexpected runtime API.');
const mailUrl = 'http://127.0.0.1:46124';
const admin = createClient(url, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const makeClient = () => createClient(url, status.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const server = await createServer({ mode: 'demo', configFile: 'apps/web/vite.config.ts', server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
const { SupabaseAuthAdapter } = await server.ssrLoadModule('/@fs/' + process.cwd().replaceAll('\\', '/') + '/libs/data-access-supabase/src/lib/supabase-auth.adapter.ts');
const results = [];
const clients = [];
const users = [];
const organizations = [];
function check(condition, name) {
  if (!condition) throw new Error(name);
  results.push({ name, status: 'PASS' });
  console.log(`PASS: ${name}`);
}
function pair() {
  const client = makeClient();
  clients.push(client);
  return { client, auth: new SupabaseAuthAdapter({ getClient: () => client }, null) };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const request = (email) => ({ email, createAccount: true, acceptTerms: true, acceptPrivacy: true, legalDocumentVersions: { terms: "2026-08-31", privacy: "2026-08-31" } });
async function mailCode(email, previousId) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const response = await fetch(`${mailUrl}/api/v1/messages`);
    const { messages = [] } = response.ok ? await response.json() : {};
    const latest = messages.find((message) => message.ID !== previousId && message.To?.some((to) => to.Address === email));
    if (latest) {
      const message = await fetch(`${mailUrl}/api/v1/message/${latest.ID}`).then((res) => res.json());
      const code = /<strong>(\d{6})<\/strong>/.exec(message.HTML)?.[1];
      if (code) return { code, id: latest.ID };
    }
    await sleep(100);
  }
  throw new Error('Mail catcher did not receive an OTP template.');
}
let failed = false;
try {
  const run = Date.now();
  const email = `otpnew${run}@example.com`;
  const { client, auth } = pair();
  check((await auth.requestEmailOtp(request(email))).ok, 'new account: request accepted');
  const pendingSession = await client.auth.getSession();
  check(!pendingSession.data.session, 'no session before code verification');
  const firstMail = await mailCode(email);
  const early = await auth.requestEmailOtp(request(email));
  check(!early.ok && early.error.code === 'RATE_LIMITED', 'server resend rate limit');
  const wrong = await auth.verifyEmailOtp({ email, code: firstMail.code === '111111' ? '222222' : '111111' });
  check(!wrong.ok && wrong.error.reason === 'emailOtpInvalid', 'wrong code rejected');
  check((await auth.verifyEmailOtp({ email, code: firstMail.code })).ok, 'new account: mail code creates session');
  const verified = await client.auth.getUser();
  const userId = verified.data.user?.id;
  if (userId) users.push(userId);
  check(!!userId && !!verified.data.user.email_confirmed_at, 'email confirmed on server');
  const destination = await client.rpc('resolve_onboarding_destination');
  check(!destination.error && destination.data?.kind === 'workspace_required', 'OTP consent enables onboarding');
  const membership = await admin.from('organization_members').select('role').eq('user_id', userId);
  check(!membership.error && membership.data.length === 0, 'new user gets no workspace role');
  const replay = await auth.verifyEmailOtp({ email, code: firstMail.code });
  check(!replay.ok, 'used code cannot be replayed');
  const { data: tokens } = await client.auth.getSession();
  const restored = pair();
  check(!(await restored.client.auth.setSession({ access_token: tokens.session.access_token, refresh_token: tokens.session.refresh_token })).error, 'session restores with valid server tokens');
  check((await restored.client.auth.getUser()).data.user?.id === userId, 'restored session keeps identity');
  const ownOrganizations = await restored.client.from('organizations').select('id');
  check(!ownOrganizations.error && ownOrganizations.data.length === 0, 'RLS gives new user no foreign workspaces');
  check((await restored.auth.signOut()).ok, 'sign-out succeeds');
  check(!(await restored.client.auth.getSession()).data.session, 'sign-out clears client session');

  const existingEmail = `otpexisting${run}@example.com`;
  const password = `Synthetic-${crypto.randomUUID()}!`;
  const created = await admin.auth.admin.createUser({ email: existingEmail, password, email_confirm: true });
  if (created.data.user) users.push(created.data.user.id);
  check(!created.error && !!created.data.user, 'existing password account fixture');
  const existing = pair();
  check((await existing.auth.requestEmailOtp(request(existingEmail))).ok, 'existing account: request accepted');
  const existingMail = await mailCode(existingEmail);
  const existingResult = await existing.auth.verifyEmailOtp({ email: existingEmail, code: existingMail.code });
  check(existingResult.ok && existingResult.data.user.id === created.data.user.id, 'existing account: same user id, no duplicate');
  const denied = await existing.client.rpc('resolve_onboarding_destination');
  check(denied.error?.code === '42501', 'no onboarding before consent');
  const accepted = await existing.client.rpc('accept_current_legal_documents', {
    p_terms_version: '2026-08-31', p_privacy_version: '2026-08-31',
  });
  check(!accepted.error, 'authenticated consent accepted');
  const org = await existing.client.rpc('create_organization', { p_name: 'OTP test', p_slug: `otp-${run}` });
  if (org.data?.id) organizations.push(org.data.id);
  check(!org.error && !!org.data?.id, 'existing authorization RPC remains usable');
  await existing.auth.signOut();
  const passwordResult = await existing.auth.signInWithPassword({ email: existingEmail, password });
  check(passwordResult.ok && passwordResult.data.user.id === created.data.user.id, 'password sign-in still works');

  const signupEmail = `otppasswordsignup${run}@example.com`;
  const legacy = pair();
  const signup = await legacy.auth.signUpWithPassword({ email: signupEmail, password, acceptTerms: true, acceptPrivacy: true, legalDocumentVersions: { terms: "2026-08-31", privacy: "2026-08-31" } });
  check(signup.ok && signup.data.kind === 'email_confirmation_required', 'password signup still requires confirmation');
  const signupMail = await mailCode(signupEmail);
  const confirmation = await legacy.auth.verifyEmailConfirmationOtp(signupEmail, signupMail.code);
  if (confirmation.ok) users.push(confirmation.data.user.id);
  check(confirmation.ok, 'password signup confirmation still accepts real email code');

  const absentEmail = `otpabsent${run}@example.com`;
  const onlyExisting = pair();
  const absentRequest = await onlyExisting.auth.requestEmailOtp({ email: absentEmail, createAccount: false });
  check(absentRequest.ok, 'existing-only request stays neutral for absent account');
  const noNewUser = await admin.auth.admin.listUsers({ perPage: 1000 });
  check(!noNewUser.data.users.some((user) => user.email === absentEmail), 'existing-only request cannot create account');

  const resendEmail = `otpresend${run}@example.com`;
  const resendPair = pair();
  check((await resendPair.auth.requestEmailOtp(request(resendEmail))).ok, 'resend fixture request');
  const oldMail = await mailCode(resendEmail);
  await sleep(2200);
  check((await resendPair.auth.requestEmailOtp(request(resendEmail))).ok, 'resend after server cooldown');
  const newMail = await mailCode(resendEmail, oldMail.id);
  check(!(await resendPair.auth.verifyEmailOtp({ email: resendEmail, code: oldMail.code })).ok, 'replaced code rejected');
  const afterResend = await resendPair.auth.verifyEmailOtp({ email: resendEmail, code: newMail.code });
  if (afterResend.ok) users.push(afterResend.data.user.id);
  check(afterResend.ok, 'latest resent code accepted');

  const expiredEmail = `otpexpired${run}@example.com`;
  const expiredPair = pair();
  check((await expiredPair.auth.requestEmailOtp(request(expiredEmail))).ok, 'expiry fixture request');
  const expiredMail = await mailCode(expiredEmail);
  await sleep(11_000);
  check(!(await expiredPair.auth.verifyEmailOtp({ email: expiredEmail, code: expiredMail.code })).ok, 'server expires code (10-second fixture)');

  // Pending signup users are also synthetic and belong to this disposable stack.
  const list = await admin.auth.admin.listUsers({ perPage: 1000 });
  for (const user of list.data.users) if (user.email?.includes(String(run)) && !users.includes(user.id)) users.push(user.id);
} catch {
  failed = true;
  // SDK errors can contain credentials. Keep unexpected exceptions private.
  console.error('FAIL: runtime check failed; last PASS identifies the completed step.');
} finally {
  for (const client of clients) await client.auth.signOut().catch(() => {});
  // These lists contain only actors created by this process in the fixed isolated stack.
  for (const id of organizations) await admin.from('organizations').delete().eq('id', id);
  for (const id of users) await admin.auth.admin.deleteUser(id);
  await server.close();
  await mkdir('docs/internal/EMAIL-OTP-01', { recursive: true });
  await writeFile('docs/internal/EMAIL-OTP-01/runtime-result.json', JSON.stringify({ at: new Date().toISOString(), fixture: 'gorecore-email-otp-test', fixtureExpirySeconds: 10, fixtureCooldownSeconds: 2, failed, results }, null, 2));
}
process.exitCode = failed ? 1 : 0;
