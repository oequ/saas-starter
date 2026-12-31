import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { parse } from 'smol-toml';
import { assemble, plan, select, version } from './core-server.mjs';
import { checkInstall } from './check-core-install.mjs';
import { migrationId, projectName, routineName } from './product-database.mjs';

const sqlName = /^\d{4,}_[a-zA-Z0-9_-]+\.sql$/;
const digest = text => createHash('sha256').update(text).digest('hex');
const validPath = path => typeof path === 'string' && path.split('/').every(part =>
  /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part));

function fields(obj, allowed) {
  assert.ok(obj && typeof obj === 'object' && !Array.isArray(obj));
  assert.ok(Object.keys(obj).every(key => allowed.includes(key)));
}

function unique(list, pattern) {
  assert.ok(Array.isArray(list) && list.length === new Set(list).size);
  for (const item of list) assert.match(item, pattern);
}

export function validate(profile) {
  fields(profile, ['format', 'id', 'core', 'database', 'checks']);
  const { id, core, database: db, checks } = profile;
  assert.equal(profile.format, 1);
  assert.match(id, projectName);
  if (core !== null) {
    fields(core, ['version', 'modules', 'client']);
    assert.equal(core.version, version);
    unique(core.modules, projectName);
    select(core.modules);
    assert.ok(core.modules.length && (core.client === '.' || validPath(core.client)));
  }
  fields(db, ['project', 'major', 'port', 'config', 'migrations', 'scope', 'routines']);
  assert.match(db.project, projectName);
  assert.ok(Number.isInteger(db.major) && db.major > 0);
  assert.ok(db.port === undefined || (Number.isInteger(db.port) && db.port > 0 && db.port <= 65535));
  assert.ok(db.config === undefined || (validPath(db.config) && db.config.endsWith('.toml')));
  assert.ok(db.scope === undefined || db.scope === 'selected');
  unique(db.migrations, sqlName);
  assert.ok(db.routines && typeof db.routines === 'object' && !Array.isArray(db.routines));
  for (const [name, hash] of Object.entries(db.routines)) {
    assert.match(name, routineName);
    if (hash !== null) assert.match(hash, /^[a-f0-9]{64}$/);
  }
  unique(checks, projectName);
  assert.ok(checks.length);
}

function reader(directory) {
  const root = realpathSync(directory);
  return path => {
    const file = realpathSync(resolve(root, path));
    const rel = relative(root, file);
    assert.ok(!isAbsolute(rel) && !rel.startsWith('..'));
    return readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  };
}

function checkClient(read, client, lock) {
  try {
    const json = file => JSON.parse(read(client + '/' + file));
    const sdk = 'node_modules/@gorecore/core';
    const installed = json(sdk + '/package.json').version;
    const pinned = json('package-lock.json').packages[sdk].version;
    assert.equal(pinned, installed);
    assert.equal(installed, lock.version);
    const server = json(sdk + '/server.json');
    const known = new URL('../supabase/releases/' + lock.version + '.json', import.meta.url);
    assert.deepEqual(server, JSON.parse(readFileSync(known, 'utf8')));
    checkInstall(server, lock, []);
    return { status: 'match', version: installed };
  } catch {
    return { status: 'missing-or-incompatible' };
  }
}

function checkSettings(config, spec, functions) {
  const different = functions.filter(fn => {
    const actual = config.functions?.[fn];
    return actual?.verify_jwt !== spec.functions?.[fn]?.verify_jwt || actual?.enabled === false;
  });
  const hook = spec.auth?.hook?.custom_access_token;
  const actual = config.auth?.hook?.custom_access_token;
  if (hook && ((actual?.enabled ?? false) !== hook.enabled || (hook.enabled && actual.uri !== hook.uri))) {
    different.push('auth.hook.custom_access_token');
  }
  const totp = spec.auth?.mfa?.totp;
  if (totp && ['enroll_enabled', 'verify_enabled'].some(key => config.auth?.mfa?.totp?.[key] !== totp[key])) {
    different.push('auth.mfa.totp');
  }
  return different;
}

function checkCore(read, core, config, issues) {
  const target = assemble(core.modules).lock;
  const source = { target, client: { status: 'unverified' }, files: { status: 'unverified' } };
  let lock;
  try {
    lock = JSON.parse(read('core.lock.json'));
  } catch (error) {
    issues.push(error.code === 'ENOENT' ? 'missing-lock' : 'incompatible-lock');
    return source;
  }
  try {
    source.sql = plan(lock, target);
  } catch (error) {
    if (error.code !== 'LATE_CORE_MIGRATION') {
      issues.push('incompatible-lock');
      return source;
    }
    source.late = error.late;
    source.sql = target.migrations.filter(file => !lock.migrations.includes(file));
  }
  source.lock = lock;
  source.client = checkClient(read, core.client, lock);
  if (source.client.status !== 'match') issues.push('client');
  const paths = Object.keys(lock.hashes);
  const different = paths.filter(path => {
    try {
      return digest(read('supabase/' + path)) !== lock.hashes[path];
    } catch { return true; }
  });
  source.files = { status: different.length ? 'drift' : 'match', total: paths.length, different };
  if (different.length) issues.push('core-files');
  if (!different.includes('core.config.toml') && config) {
    const spec = parse(read('supabase/core.config.toml'));
    source.settings = checkSettings(config, spec, lock.functions);
    if (source.settings.length) issues.push('function-settings');
  }
  return source;
}

// A target migration may already belong to the product, including on an untracked install.
function checkMigrations(root, read, db, core, issues) {
  const target = core?.target.migrations ?? [];
  const directory = 'supabase/migrations/';
  let disk = [];
  try {
    disk = readdirSync(resolve(root, directory)).filter(name => name.endsWith('.sql')).sort();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const baseline = core?.lock?.migrations ?? target.filter(file => disk.includes(file));
  const expected = [...baseline, ...db.migrations];
  const hashes = {};
  const missing = expected.filter(file => {
    try {
      hashes[file] = digest(read(directory + file));
      return false;
    } catch { return true; }
  });
  const extra = db.scope === 'selected' ? [] : disk.filter(file => !expected.includes(file));
  const collisions = [];
  const slots = new Map();
  for (const file of [...target, ...db.migrations, ...extra.filter(name => sqlName.test(name))]) {
    const key = BigInt(migrationId(file));
    if (slots.has(key)) collisions.push([slots.get(key), file]);
    else slots.set(key, file);
  }
  const changed = baseline.filter(file => hashes[file] && hashes[file] !== core.target.hashes['migrations/' + file]);
  const late = (core?.sql ?? []).filter(file =>
    core.late?.includes(file) ||
    db.migrations.some(other => BigInt(migrationId(other)) > BigInt(migrationId(file))));
  if (missing.length || extra.length) issues.push('migration-files');
  if (changed.length || collisions.length) issues.push('migration-conflict');
  if (late.length) issues.push('late-migration');
  return { baseline, missing, extra, collisions, changed, late, hashes };
}

export function inspectFiles(root, profile, issues) {
  const read = reader(root);
  const db = profile.database;
  let config;
  try {
    config = parse(read(db.config ?? 'supabase/config.toml'));
  } catch { issues.push('invalid-config'); }
  if (config && (config.project_id !== db.project || config.db?.major_version !== db.major ||
      (db.port !== undefined && config.db?.port !== db.port))) issues.push('identity');
  const core = profile.core && checkCore(read, profile.core, config, issues);
  if (core?.lock) {
    core.occupied = Object.keys(core.target.hashes).filter(file =>
      !Object.hasOwn(core.lock.hashes, file) && existsSync(resolve(root, 'supabase', file)));
    if (core.occupied.length) issues.push('occupied-path');
  }
  const { hashes, ...migrations } = checkMigrations(root, read, db, core, issues);
  const fingerprint = digest(JSON.stringify([profile, core?.lock, config, hashes]));
  return { core, migrations, fingerprint };
}

export function preview({ lock, target, sql }) {
  const changed = Object.keys(target.hashes).filter(file => lock.hashes[file] !== target.hashes[file]);
  const retired = Object.keys(lock.hashes).filter(file => !Object.hasOwn(target.hashes, file));
  return { from: lock.version, to: target.version, modules: target.modules, sql, changed, retired };
}
