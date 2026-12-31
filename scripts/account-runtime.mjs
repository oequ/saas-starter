// Disposable local integration fixture. No published ports, external mail or shared volumes.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { gatewayFixture, restoreSnapshot } from './gateway-fixture.mjs';
import { assemble, plan, verify } from './core-server.mjs';

export function check(value, step) {
  if (!value) throw new Error('Fixture failed: ' + step);
}

const images = {
  db: 'public.ecr.aws/supabase/postgres:17.6.1.165',
  auth: 'public.ecr.aws/supabase/gotrue:v2.196.0',
  rest: 'public.ecr.aws/supabase/postgrest:v16.1',
  mail: 'axllent/mailpit:v1.29',
  client: process.env.GORECORE_TEST_NODE_IMAGE || 'node:22-alpine',
};

function docker(args, input, env) {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf8', input, env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'], timeout: 90000,
    }).trim();
  } catch {
    // Never print environment values, SQL or a response body.
    throw new Error('Local Docker operation failed: ' + args[0]);
  }
}

// Send HTTP over stdin to the isolated client. No daemon socket inside the stack.
const transport = `
const lines = require('node:readline').createInterface({ input: process.stdin });
lines.on('line', async line => {
  const { id, url, method, headers, body } = JSON.parse(line);
  try {
    const response = await fetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(10000) });
    console.log(JSON.stringify({ id, status: response.status, headers: Object.fromEntries(response.headers), data: await response.text() }));
  } catch { console.log(JSON.stringify({ id, status: 0 })); }
});
`;

function connect(container) {
  const proc = spawn('docker', ['exec', '-i', container, 'node', '-e', transport],
    { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const pending = new Map();
  let next = 0;
  createInterface({ input: proc.stdout }).on('line', line => {
    const res = JSON.parse(line);
    pending.get(res.id)?.(res);
    pending.delete(res.id);
  });
  const fail = () => {
    for (const resolve of pending.values()) resolve({ status: 0 });
    pending.clear();
  };
  proc.stdin.on('error', fail);
  proc.on('exit', fail);
  return {
    close: () => proc.stdin.end(),
    async request(url, init = {}) {
      const parsed = new URL(url);
      check(['http://auth:9999', 'http://rest:3000', 'http://mail:8025', 'http://gateway:8000', 'http://snapshot:3000'].includes(parsed.origin), 'isolated target');
      const id = ++next;
      const headers = Object.fromEntries(new Headers(init.headers));
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding']) delete headers[key];
      const result = await new Promise(resolve => {
        const timer = setTimeout(() => { pending.delete(id); resolve({ status: 0 }); }, 15000);
        pending.set(id, response => { clearTimeout(timer); resolve(response); });
        proc.stdin.write(JSON.stringify({ id, url, method: init.method, headers, body: init.body }) + '\n');
      });
      if (!result.status) throw new Error('Isolated service unavailable: ' + parsed.hostname);
      return new Response([204,205,304].includes(result.status) ? null : result.data, result);
    },
  };
}

async function wait(name, ready) {
  for (let i = 0; i < 80; i++) {
    try { if (await ready()) return; } catch { /* booting */ }
    await sleep(400);
  }
  throw new Error('Startup timeout: ' + name);
}

export async function withAuthStack(test, modules = ['workspaces', 'account-security'], options = {}) {
  verify();
  const { lock, files } = assemble(modules);
  const initial = options.upgradeFrom ?? lock;
  const pending = plan(initial, lock);
  check(initial.modules.includes('account-security'), 'session checks installed at startup');
  for (const migration of initial.migrations) {
    const key = 'migrations/' + migration;
    check(initial.hashes[key] === lock.hashes[key], 'immutable starting migrations');
  }
  const endpoint = process.env.DOCKER_HOST || docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  check(/^(unix|npipe):/.test(endpoint), 'local engine only');
  const runtime = options.gateway ? { ...images, gateway: 'public.ecr.aws/supabase/kong:2.8.1', snapshot: images.rest } : images;
  for (const tag of new Set(Object.values(runtime))) {
    check(/^[-@:/a-z0-9.]+$/.test(tag) && !tag.startsWith('-'), 'local image name');
    try { docker(['image','inspect','--format','{{.Id}}',tag]); }
    catch { throw new Error('Missing local image: ' + tag); }
  }
  const name = 'auth-test-' + randomUUID();
  const label = 'fixture.id=' + name;
  const password = randomBytes(26).toString('hex');
  const jwt = randomBytes(32).toString('hex');
  const gateway = options.gateway ? gatewayFixture(jwt) : null;
  const nodes = [];
  let bridge;
  function start(role, env, cmd = []) {
    const id = docker(['run','--pull=never','-d','--label',label,'--network',name,'--network-alias',role,
      '--log-driver','none', ...Object.keys(env).flatMap(k => ['-e', k]), runtime[role], ...cmd], undefined, env);
    nodes.push(id);
    return id;
  }
  docker(['network','create','--internal','--label',label,name]);
  const cleanup = () => {
    bridge?.close();
    const ids = docker(['ps','-aq','--filter','label='+label]).split(/\s+/).filter(Boolean);
    if (ids.length) docker(['rm','-fv',...ids]);
    docker(['network','rm',name]);
    console.log('Removed isolated stack');
  };
  const abort = () => { cleanup(); process.exit(130); };
  process.once('SIGINT', abort);
  try {
    check(docker(['network','inspect','--format','{{.Internal}}',name]) === 'true','internal network');
    const db = start('db', { POSTGRES_USER:'supabase_admin', POSTGRES_PASSWORD:password, POSTGRES_DB:'postgres',
      JWT_SECRET:jwt, JWT_EXP:'3600' }, ['postgres','-c','config_file=/etc/postgresql/postgresql.conf',
      '-c','cron.launch_active_jobs=off','-c','log_min_messages=fatal']);
    const sql = (input, role = 'postgres') => docker(['exec','-i',db,'psql','-XAtq','-v','ON_ERROR_STOP=1','-U',role,'-d','postgres'],input);
    start('mail', { MP_MAX_MESSAGES:'30' });
    bridge = connect(start('client', {}, ['node','-e','setInterval(() => {}, 60000)']));
    const { request } = bridge;
    await wait('database', () => docker(['exec',db,'pg_isready','-h','127.0.0.1','-U','postgres']).includes('accepting connections'));
    sql(`alter user supabase_auth_admin password '${password}'; alter user authenticator password '${password}';`, 'supabase_admin');
    console.log('Isolated database ready');
    start('auth', {
      GOTRUE_API_HOST:'0.0.0.0', GOTRUE_API_PORT:'9999', API_EXTERNAL_URL:gateway ? 'http://gateway:8000' : 'http://auth:9999',
      ...(gateway ? { GOTRUE_MAILER_URLPATHS_CONFIRMATION: '/auth/v1/verify' } : {}),
      GOTRUE_DB_DRIVER:'postgres', GOTRUE_DB_DATABASE_URL:'postgres://supabase_auth_admin:'+password+'@db:5432/postgres',
      GOTRUE_SITE_URL:'http://app.invalid', GOTRUE_JWT_ADMIN_ROLES:'service_role',
      GOTRUE_JWT_AUD:'authenticated', GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated', GOTRUE_JWT_SECRET:jwt,
      GOTRUE_JWT_EXP:'3600', GOTRUE_EXTERNAL_EMAIL_ENABLED:'true', GOTRUE_MAILER_AUTOCONFIRM:options.requireConfirmation ? 'false' : 'true',
      GOTRUE_MFA_TOTP_ENROLL_ENABLED:'true', GOTRUE_MFA_TOTP_VERIFY_ENABLED:'true',
      GOTRUE_SMTP_HOST:'mail', GOTRUE_SMTP_PORT:'1025', GOTRUE_SMTP_ADMIN_EMAIL:'sender@example.invalid',
      GOTRUE_SMTP_MAX_FREQUENCY:'1s', GOTRUE_RATE_LIMIT_EMAIL_SENT:'30', GOTRUE_RATE_LIMIT_VERIFY:'150',
    });
    await wait('Auth', async () => (await request('http://auth:9999/health')).ok);
    // The test runner applies SQL directly. Keep its local migration history atomic
    // with each application so the installation checker can inspect the live database.
    if (options.trackMigrations) {
      sql('create schema if not exists supabase_migrations; create table if not exists '
        + 'supabase_migrations.schema_migrations(version text primary key,name text not null);');
    }
    function migration(path, body) {
      const match = /^(\d{4,})_([a-z0-9_-]+)\.sql$/i.exec(path);
      check(match && typeof body === 'string' && body.trim(), 'migration source');
      return body + (options.trackMigrations
        ? "\ninsert into supabase_migrations.schema_migrations(version,name) values ('" + match[1] + "','" + match[2] + "');"
        : '');
    }
    function migrate(path, body) {
      sql('begin;\n' + migration(path, body) + "\nnotify pgrst, 'reload schema';\ncommit;");
    }
    for (const path of initial.migrations) {
      try { migrate(path, files.get('migrations/'+path)); }
      catch { throw new Error('Migration failed: ' + path); }
    }
    const restConfig = database => ({ PGRST_DB_URI:'postgres://authenticator:'+password+'@db:5432/'+database, PGRST_DB_SCHEMAS:'public',
      PGRST_DB_ANON_ROLE:'anon', PGRST_JWT_SECRET:jwt, PGRST_DB_PRE_REQUEST:'public.check_account_session',
      PGRST_DB_EXTRA_SEARCH_PATH:'public,extensions' });
    start('rest', restConfig('postgres'));
    await wait('Data API', async () => (await request('http://rest:3000/')).ok);
    await wait('Mailpit', async () => (await request('http://mail:8025/api/v1/messages')).ok);
    if (gateway) {
      start('gateway', gateway.env);
      await wait('gateway', async () => (await request('http://gateway:8000/auth/v1/health',
        { headers: { apikey: gateway.key } })).ok);
    }
    const members = JSON.parse(docker(['network','inspect','--format','{{json .Containers}}',name]));
    check(Object.keys(members).length === nodes.length && nodes.every(n => n in members), 'exclusive network');
    console.log('Auth, Data API and mail capture ready');
    const apiFetch = (url, init) => {
      const path = new URL(url);
      const [_, service, version, ...segments] = path.pathname.split('/');
      check(version === 'v1' && ['auth','rest'].includes(service), 'API path');
      if (gateway) return request('http://gateway:8000' + path.pathname + path.search, init);
      return request((service === 'auth' ? 'http://auth:9999/' : 'http://rest:3000/') + segments.join('/') + path.search, init);
    };
    // Apply only the validated delta. A failed upgrade leaves the old schema intact.
    let upgraded = false;
    function upgrade() {
      if (upgraded || !pending.length) return [];
      const updates = pending.map(path => migration(path, files.get('migrations/' + path)));
      sql("begin;\n" + updates.join('\n') + "\nnotify pgrst, 'reload schema';\ncommit;");
      upgraded = true;
      return [...pending];
    }
    async function restore() {
      check(gateway, 'restore stack');
      const read = restoreSnapshot(docker, db);
      start('snapshot', restConfig('restored'));
      await wait('restored API', async () => (await request('http://snapshot:3000/')).ok);
      return read;
    }
    return await test({ apiFetch, request, sql, name, upgrade, migrate, restore, anonKey: gateway?.key });
  } finally {
    process.off('SIGINT', abort);
    cleanup();
  }
}
