import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { assemble, verify, version } from './core-server.mjs';
import { inspect } from './product-check.mjs';
import { validate } from './product-files.mjs';
import { snapshotSql } from './product-database.mjs';

const config = 'project_id = "example"\n[db]\nport = 55522\nmajor_version = 17\n';
const hash = 'a'.repeat(64);

test('installation and diagnostic examples select the same release as the server', () => {
  const doc = file => readFileSync(new URL('../docs/' + file, import.meta.url), 'utf8');
  const example = doc('PRODUCT_CHECK.md').split('```json')[1].split('```')[0];
  const profile = JSON.parse(example);
  validate(profile);
  assert.equal(profile.core.version, version);
  assert.ok(doc('MODULES.md').includes('gorecore-core-' + version + '.tgz'));
});

function fixture(t, installed = 'billing', sql = ['0100_example.sql']) {
  const root = mkdtempSync(join(tmpdir(), 'product-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const { lock, files } = assemble([installed]);
  const settings = files.get('core.config.toml');
  for (const [file, text] of files) write('supabase/' + file, text.replaceAll('\n', '\r\n'));
  for (const file of sql) write('supabase/migrations/' + file, 'select 1;');
  write('core.lock.json', lock);
  write('supabase/config.toml', config + settings);
  const sdk = 'node_modules/@gorecore/core';
  write(sdk + '/package.json', { version });
  write(sdk + '/server.json', verify());
  write('package-lock.json', { packages: { [sdk]: { version } } });
  const profile = {
    format: 1, id: 'example', core: { version, modules: ['billing'], client: '.' },
    database: { major: 17, port: 55522, project: 'example', migrations: sql,
      routines: { 'public.example': hash, 'public.optional_body': null } },
    checks: ['smoke'],
  };
  const db = {
    major: 17,
    migrations: [...lock.migrations, ...sql].map(file => {
      const [, version, name] = file.match(/^(\d+)_(.+)\.sql$/);
      return { version, name };
    }),
    routines: [{ name: 'public.example', hash }, { name: 'public.optional_body' }],
  };
  const entry = { root, profile };
  const check = () => inspect([entry], () => db)[0];
  const pass = () => {
    entry.results = { id: profile.id, fingerprint: check().fingerprint, checks: { smoke: 'pass' } };
  };
  return { root, write, entry, profile, db, check, pass, settings };
}

test('matching files and client cannot hide a missing product migration or a stale routine', t => {
  const { db, check, pass } = fixture(t);
  pass();
  assert.equal(check().status, 'current');
  db.migrations.pop();
  db.routines[0].hash = 'b'.repeat(64);
  const report = check();
  assert.equal(report.core.files.status, 'match');
  assert.equal(report.core.client.status, 'match');
  assert.deepEqual(report.database.migrations.core.applied, assemble(['billing']).lock.migrations);
  assert.deepEqual(report.database.migrations.product.pending, ['0100_example.sql']);
  assert.equal(report.database.routines['public.example'], 'different');
  assert.equal(report.status, 'blocked');
  assert.equal(report.preview, null);
});

test('missing history, missing evidence and failed acceptance are distinct', t => {
  const { entry, pass, check, write } = fixture(t);
  assert.equal(check().status, 'unverified');
  pass();
  assert.equal(inspect([entry])[0].status, 'unverified');
  assert.equal(inspect([entry], () => { throw Error(); })[0].database.status, 'unverified');
  entry.results.checks.smoke = 'fail';
  assert.equal(check().status, 'blocked');
  pass();
  write('supabase/migrations/0100_example.sql', 'select 2;');
  assert.equal(check().acceptance.status, 'stale');
  assert.equal(check().status, 'unverified');
});

test('preview is read-only and requires evidence for the installed baseline', t => {
  const { pass, check } = fixture(t, 'auth', []);
  assert.equal(check().preview, null);
  pass();
  const report = check();
  assert.equal(report.status, 'update');
  assert.deepEqual(report.preview.sql, assemble(['billing']).lock.migrations);
  assert.ok(report.preview.changed.includes('functions/yookassa-webhook/index.ts'));
  assert.deepEqual(check(), report);
});

test('late module SQL after product SQL requires manual ordering', t => {
  const { pass, check } = fixture(t, 'auth');
  pass();
  assert.deepEqual(check().migrations.late, ['0000_core.sql', '0036_onboarding.sql', '0037_atomic_payment.sql']);
  assert.equal(check().preview, null);
});

test('adding billing after workspace roles keeps the verified baseline but blocks the upgrade', t => {
  const { pass, check } = fixture(t, 'workspaces', []);
  pass();
  const report = check();
  assert.equal(report.status, 'blocked');
  assert.deepEqual(report.issues, ['late-migration']);
  assert.equal(report.core.files.status, 'match');
  assert.equal(report.core.client.status, 'match');
  assert.equal(report.database.status, 'match');
  assert.deepEqual(report.migrations.late, ['0037_atomic_payment.sql']);
  assert.equal(report.preview, null);
});

test('a hole in recorded history is flagged even if the package is current', t => {
  const { db, check } = fixture(t);
  db.migrations = db.migrations.filter(row => row.version !== '0037');
  const report = check();
  assert.deepEqual(report.database.migrations.late, ['0037_atomic_payment.sql']);
  assert.ok(report.issues.includes('late-migration'));
  assert.equal(report.preview, null);
});

test('a shared baseline is not a collision even when the lock is missing', t => {
  const { check, root, write } = fixture(t, 'workspaces', ['0037_example.sql']);
  rmSync(join(root, 'core.lock.json'));
  const report = check();
  assert.ok(report.issues.includes('missing-lock'));
  assert.deepEqual(report.migrations.collisions, [['0037_atomic_payment.sql', '0037_example.sql']]);
  assert.deepEqual(report.migrations.changed, []);
  write('supabase/migrations/0000_core.sql', 'select 1;');
  assert.deepEqual(check().migrations.changed, ['0000_core.sql']);
});

test('account security checks both TOTP operations in the target config', t => {
  const { write, settings, profile, pass, check } = fixture(t, 'account-security', []);
  profile.core.modules = ['account-security'];
  pass();
  assert.equal(check().status, 'current');
  for (const key of ['enroll_enabled', 'verify_enabled']) {
    write('supabase/config.toml', config + settings.replace(key + ' = true', key + ' = false'));
    const report = check();
    assert.deepEqual(report.core.settingsDrift, ['auth.mfa.totp']);
    assert.equal(report.status, 'blocked');
  }
});

test('client metadata, locked files and effective function settings are independent', t => {
  const { write, settings, check } = fixture(t);
  write('package-lock.json', { packages: {} });
  write('supabase/templates/email-code.html', 'local edit');
  write('supabase/config.toml', config + settings.replace('verify_jwt = true', 'verify_jwt = false')
    .replace('enabled = true', 'enabled = false'));
  const report = check();
  assert.deepEqual(report.core.files.different, ['templates/email-code.html']);
  assert.equal(report.core.client.status, 'missing-or-incompatible');
  assert.deepEqual(report.core.settingsDrift, ['billing-list-invoices', 'auth.hook.custom_access_token']);
  assert.equal(report.status, 'blocked');
});

test('a SQL-only profile can select its own files but cannot ignore foreign history', t => {
  const { profile, pass, check, db } = fixture(t);
  profile.core = null;
  profile.database.scope = 'selected';
  pass();
  assert.equal(check().core, null);
  assert.equal(check().status, 'blocked');
  db.migrations = db.migrations.slice(-1);
  assert.equal(check().status, 'current');
  delete profile.database.port;
  assert.equal(check().database.status, 'unverified');
});

test('shared identifiers, ports and config mismatches prevent probing', t => {
  const { entry, profile } = fixture(t);
  const other = structuredClone(entry);
  other.profile.id = 'second';
  const third = structuredClone(entry);
  third.profile.id = 'third';
  third.profile.database.project = 'different';
  other.profile.database.port++;
  let calls = 0;
  const reports = inspect([entry, other, third], () => calls++);
  assert.ok(reports[0].issues.includes('shared-port'));
  assert.ok(reports[1].issues.includes('shared-project'));
  assert.ok(reports[2].issues.includes('shared-port'));
  profile.database.port++;
  assert.ok(inspect([entry], () => calls++)[0].issues.includes('identity'));
  assert.equal(calls, 0);
});

test('server identity and migration names must match, overloads need review', t => {
  const { entry, check, db } = fixture(t);
  assert.ok(inspect([entry], () => ({ mismatch: true }))[0].issues.includes('database-identity'));
  db.migrations[0].name = 'other';
  db.routines.push(db.routines[0]);
  db.routines.splice(1, 1);
  const report = check();
  assert.deepEqual(report.database.migrations.core.conflicts, ['0000_core.sql']);
  assert.equal(report.database.routines['public.example'], 'ambiguous');
  assert.equal(report.database.routines['public.optional_body'], 'missing');
  assert.equal(report.status, 'blocked');
});

test('new module files must not replace a path already used by the product', t => {
  const { write, check, pass } = fixture(t, 'workspaces', []);
  const file = 'functions/yookassa-webhook/index.ts';
  write('supabase/' + file, '// local implementation');
  pass();
  const report = check();
  assert.deepEqual(report.core.occupied, [file]);
  assert.ok(report.issues.includes('occupied-path'));
  assert.ok(report.issues.includes('late-migration'));
  assert.equal(report.preview, null);
});

test('metadata lookup is read-only and accepts only qualified function names', () => {
  assert.match(snapshotSql(['public.example']), /^begin read only;/);
  assert.throws(() => snapshotSql(['public.example()']));
  assert.throws(() => snapshotSql(['example']));
});

test('the CLI works offline and rejects unknown fields without printing inputs', t => {
  const { root, write, profile } = fixture(t);
  const run = () => spawnSync(process.execPath, [join(import.meta.dirname, 'product-check.mjs'),
    '--json', '--root', root], { encoding: 'utf8' });
  write('product.gorecore.json', profile);
  const result = run();
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).products[0].status, 'unverified');
  write('product.gorecore.json', { ...profile, command: 'unexpected text' });
  const invalid = run();
  assert.equal(invalid.status, 1);
  assert.ok(JSON.parse(invalid.stdout).error);
  assert.ok(!invalid.stdout.includes(root) && !invalid.stdout.includes('unexpected text'));
});
