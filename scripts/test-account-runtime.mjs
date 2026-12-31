import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { createServer } from 'vite';
import { check, withAuthStack } from './account-runtime.mjs';

// RFC 6238 test client for disposable authenticator secrets.
export function totp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = Array.from(secret.replace(/=+$/, ''), c => {
    const index = alphabet.indexOf(c);
    check(index >= 0, 'authenticator alphabet');
    return index.toString(2).padStart(5, '0');
  }).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(s => parseInt(s, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}

export async function recoveryLink(request, email) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const { messages } = await (await request('http://mail:8025/api/v1/messages')).json();
    const found = messages.find(m => m.To?.some(t => t.Address === email));
    if (found) {
      const detail = await (await request('http://mail:8025/api/v1/message/' + found.ID)).json();
      const link = /href="(http:\/\/(?:auth:9999|gateway:8000\/auth\/v1)\/verify[^"]+)"/.exec(detail.HTML)?.[1];
      check(link, 'local recovery link');
      return link.replaceAll('&amp;', '&');
    }
    await sleep(100);
  }
  throw new Error('Recovery mail not received');
}

export async function run({ apiFetch, request }) {
  const server = await createServer({ mode: 'demo', configFile: 'apps/web/vite.config.ts',
    server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
  const cleanups = [];
  try {
    const { SupabaseAuthAdapter } = await server.ssrLoadModule('/@fs/' +
      process.cwd().replaceAll('\\', '/') + '/libs/data-access-supabase/src/lib/supabase-auth.adapter.ts');
    const credentials = () => ({ email: randomUUID() + '@example.invalid', password: randomBytes(20).toString('hex') });
    const make = () => createClient('http://app.invalid', 'test', { global: { fetch: apiFetch },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: randomUUID() } });
    function pair() {
      const client = make();
      const auth = new SupabaseAuthAdapter({ getClient: () => client, passwordVerifier: () => make().auth }, null);
      cleanups.push(() => auth.dispose());
      return { client, auth, security: auth.accountSecurity };
    }
    const a = pair(), b = pair(), other = pair();
    const user = credentials();
    check((await a.client.auth.signUp(user)).data.session, 'signup');
    check((await b.auth.signInWithPassword(user)).ok, 'second login');
    check((await other.client.auth.signUp(credentials())).data.session, 'unrelated account');
    const read = async pair => {
      const result = await pair.security.activity();
      check(result.ok && result.data.enforced, 'enforced account snapshot');
      return result.data.sessions;
    };
    check((await read(a)).length === 2 && (await read(other)).length === 1, 'separate identities');
    const history = await b.security.loginHistory();
    check(history.ok && history.data.length > 0, 'provider login history');
    check((await b.auth.signOut('local')).ok && (await read(a)).length === 1, 'local logout');
    check((await b.auth.signInWithPassword(user)).ok, 'login after logout');
    const previous = (await b.client.auth.getSession()).data.session.access_token;
    check((await a.auth.revokeAllOtherSessions()).ok, 'other sessions');
    const status = token => apiFetch('http://app.invalid/rest/v1/organizations?select=id',
      { headers: { authorization: 'Bearer ' + token } }).then(r => r.status);
    check(await status(previous) === 401, 'revoked token refused by pre-request');
    check((await read(other)).length === 1, 'unrelated session preserved');
    console.log('PASS session scopes, login history, isolation and pre-request');

    const enroll = async name => {
      const setup = await a.security.beginEnrollment(name);
      check(setup.ok, 'TOTP enrollment');
      check((await a.security.verify(setup.data.id, totp(setup.data.secret))).ok, 'TOTP verification');
      return setup.data;
    };
    const primary = await enroll('Primary');
    const backup = await enroll('Backup');
    check((await a.security.factors()).data?.length === 2, 'independent factors');
    const passwordAttempt = await b.auth.signInWithPassword(user);
    check(passwordAttempt.ok && passwordAttempt.data.pendingFactors?.length === 2, 'challenge on login');
    const low = (await b.client.auth.getSession()).data.session.access_token;
    check(await status(low) === 403, 'unverified access denied');
    // A verified code cannot be reused in the same time window.
    await sleep(31000 - Date.now() % 30000);
    check((await b.security.verify(backup.id, totp(backup.secret))).ok, 'backup factor');
    check((await read(b)).some(s => s.current), 'verified access');
    const newPassword = credentials().password;
    const change = currentPassword => b.auth.changePassword({ currentPassword, newPassword });
    check(!(await change('invalid-password')).ok, 'reject wrong current password');
    check((await change(user.password)).ok, 'change password with MFA');
    check((await read(b)).length === 1, 'no temporary session left');
    check((await b.security.remove(primary.id)).ok, 'remove one of two factors');
    console.log('PASS authenticator enrollment, challenge, password change and backup');

    check(!(await a.auth.signInWithPassword(user)).ok, 'old password invalid');
    check(!(await b.client.auth.resetPasswordForEmail(user.email)).error, 'request password reset');
    const link = await recoveryLink(request, user.email);
    const response = await request(link);
    const location = new URL(response.headers.get('location'));
    check(location.origin === 'http://app.invalid', 'local redirect');
    const tokens = new URLSearchParams(location.hash.slice(1));
    check(tokens.get('type') === 'recovery' && await status(tokens.get('access_token')) === 403,
      'recovery requires second factor');
    const replay = await request(link);
    check(!replay.headers.get('location')?.includes('access_token='), 'single-use link');
    console.log('PASS captured recovery mail, second factor and single-use link');
  } finally {
    for (const dispose of cleanups) dispose();
    await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  withAuthStack(run).catch(error => {
    console.error(error.message.startsWith('Fixture failed:') ? error.message : 'Account runtime check failed');
    process.exitCode = 1;
  });
}
