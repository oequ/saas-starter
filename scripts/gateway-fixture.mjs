import { createHmac } from 'node:crypto';

// Local public client credential. This is issued only for a disposable database.
export function gatewayFixture(secret) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const message = part({ alg: 'HS256', typ: 'JWT' }) + '.' +
    part({ role: 'anon', exp: Math.floor(Date.now() / 1000) + 600 });
  const key = message + '.' + createHmac('sha256', secret).update(message).digest('base64url');
  const service = (name, url, path, guarded = true) => ({
    name, url, routes: [{ name, strip_path: true, paths: [path] }],
    plugins: guarded ? [{ name: 'key-auth', config: { hide_credentials: true } }] : [],
  });
  const config = {
    _format_version: '2.1',
    consumers: [{ username: 'anonymous-client', keyauth_credentials: [{ key }] }],
    services: [
      service('auth-verify', 'http://auth:9999/verify', '/auth/v1/verify', false),
      service('auth', 'http://auth:9999/', '/auth/v1/'),
      service('data', 'http://rest:3000/', '/rest/v1/'),
    ],
  };
  return {
    key,
    env: {
      KONG_DATABASE: 'off', KONG_DECLARATIVE_CONFIG_STRING: JSON.stringify(config),
      KONG_NGINX_WORKER_PROCESSES: '1', KONG_ADMIN_LISTEN: 'off', KONG_PROXY_LISTEN: '0.0.0.0:8000',
      KONG_PLUGINS: 'key-auth', KONG_PROXY_ACCESS_LOG: 'off', KONG_ANONYMOUS_REPORTS: 'off',
    },
  };
}

// Only a fixture-owned database ID is accepted here. No host paths or product data.
export function restoreSnapshot(docker, db) {
  const run = (...args) => docker(['exec', db, ...args]);
  const user = ['-U', 'supabase_admin'];
  const file = '/tmp/fixture.dump';
  run('pg_dump', ...user, '-Fc', '-f', file, '-n', 'auth', '-n', 'public', '-n', 'private',
    '-n', 'supabase_migrations', 'postgres');
  run('createdb', ...user, '-T', 'template0', 'restored');
  run('psql', ...user, '-Xq', '-v', 'ON_ERROR_STOP=1', '-d', 'restored', '-c',
    'drop schema public restrict; create schema extensions; create extension pgcrypto schema extensions; grant usage on schema extensions to anon,authenticated,service_role;');
  run('pg_restore', ...user, '--single-transaction', '--exit-on-error', '-d', 'restored', file);
  return input => docker(['exec','-i',db,'psql','-XAtq','-v','ON_ERROR_STOP=1','-U','postgres','-d','restored'],input);
}
