import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { checkInstall } from './check-core-install.mjs';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assemble, plan, preview, select, upgrade, verify } from './core-server.mjs';

const access = '20261231071000_operations_access.sql';
const reviews = '20261231071100_trace_reviews.sql';

test('operations updates do not alter the billing-only server bundle', () => {
  const { definition, ...before } = JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.19.json', import.meta.url), 'utf8'));
  assert.deepEqual(preview(before).apply, [access, reviews]);
  const { lock } = assemble(['billing']);
  assert.ok(!lock.migrations.includes(access) && !lock.migrations.includes(reviews));
  assert.deepEqual(lock.migrations, before.migrations.filter(file => lock.migrations.includes(file)));
  for (const name of Object.keys(lock.hashes)) {
    if (name !== 'core.config.toml') assert.equal(lock.hashes[name], before.hashes[name]);
  }
});

test('standalone browser and edge clients share the same diagnostics policy', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const file = 'functions/_shared/request-diagnostics.ts';
  assert.equal(read('supabase/' + file), read('libs/data-access-supabase/src/lib/request-diagnostics.ts'));
  assert.ok(assemble(['auth']).files.has(file));
});

test('server files stay unchanged when installing the optional Node worker', () => {
  const snapshot = n => JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.' + n + '.json', import.meta.url), 'utf8'));
  const { definition: oldSpec, ...old } = snapshot(17);
  const { definition: newSpec, ...next } = snapshot(18);
  assert.deepEqual(newSpec, { ...oldSpec, version: next.version });
  assert.deepEqual(plan(old, next), []);
  assert.deepEqual(next, { ...old, version: next.version, manifest: next.manifest });
});

test('implicit dependencies and an expanded lock produce the same configuration', () => {
  const { lock } = assemble(['work-queue', 'public-api', 'account-security']);
  const expanded = assemble([...lock.modules].reverse()).lock;
  assert.deepEqual(expanded, lock);
  assert.deepEqual(plan(lock, expanded), []);
  const altered = structuredClone(lock);
  altered.hashes['core.config.toml'] = '0'.repeat(64);
  assert.throws(() => plan(altered, expanded));
});

test('preview reports affected imports even with no new migrations', () => {
  const snapshot = n => JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.' + n + '.json', import.meta.url), 'utf8'));
  const { definition, ...old } = snapshot(10);
  const original = structuredClone(old);
  const report = preview(old);
  assert.deepEqual(old, original);
  assert.deepEqual(report.modules, old.modules);
  assert.deepEqual(report.apply, []);
  assert.deepEqual(report.added, []);
  assert.deepEqual(report.removed, []);
  assert.equal(report.configuration, false);
  assert.deepEqual(report.changed, ['functions/_shared/yookassa-fulfill.ts', 'functions/_shared/yookassa.ts']);
  assert.deepEqual(report.functions, ['billing-yookassa-checkout', 'billing-yookassa-payment-status', 'yookassa-webhook']);
  const { definition: earlier, ...prior } = snapshot(15);
  assert.deepEqual(preview(prior).apply, ['20261230203500_trace_expired_work.sql', access, reviews]);
  assert.throws(() => preview(old, ['auth']), /removal/);
  old.hashes[report.changed[0]] = 'wrong';
  assert.throws(() => preview(old), /Different file/);
});

test('CLI preview and upgrade both retain selected modules when omitted', () => {
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [
    join(import.meta.dirname, 'core-server.mjs'), ...args,
  ], { encoding: 'utf8' }));
  const installed = cli('auth');
  const path = join(installed.out, 'core.lock.json');
  const forecast = cli('--preview', path);
  const upgrade = cli('--from', path);
  assert.deepEqual(upgrade.modules, ['auth']);
  assert.deepEqual(upgrade.modules, forecast.modules);
  assert.deepEqual(upgrade.apply, forecast.apply);
  assert.deepEqual(upgrade.functions, installed.functions);
});

test('preview handles unchanged installations and adding a capability', () => {
  const current = assemble(['auth']).lock;
  const report = preview(current);
  for (const key of ['added','changed','removed','functions','apply']) assert.deepEqual(report[key], []);
  assert.equal(report.configuration, false);
  const next = preview(current, ['billing']);
  assert.ok(next.added.includes('functions/yookassa-webhook/index.ts'));
  assert.ok(next.functions.includes('yookassa-webhook'));
  assert.ok(!next.functions.includes('auth-change-pending-email'));
  assert.equal(next.configuration, true);
});

test('operation-traces upgrades incrementally and remains optional', () => {
  const { definition, ...before } = JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.14.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan(before, assemble(before.modules).lock), [access]);
  assert.deepEqual(plan(before, assemble([...before.modules, 'operation-traces']).lock), [
    '20261230193000_operation_traces.sql', '20261230203500_trace_expired_work.sql', access, reviews,
  ]);
  const { definition: previousDefinition, ...previous } = JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.15.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan(previous, assemble(previous.modules).lock), ['20261230203500_trace_expired_work.sql', access, reviews]);
});

test('work-queue adds one optional migration on upgrade', () => {
  const { definition, ...before } = JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.13.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan(before, assemble(before.modules).lock), [access]);
  assert.deepEqual(plan(before, assemble([...before.modules, 'work-queue']).lock), ['20261230192000_work_queue.sql', access]);
});

test('notifications adds one optional migration on upgrade', () => {
  const { definition, ...before } = JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.12.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan(before, assemble(before.modules).lock), [access]);
  assert.deepEqual(plan(before, assemble([...before.modules, 'notifications']).lock), ['20261230190500_notifications.sql', access]);
});

test('release covers all production functions and migration bytes', () => {
  const full = verify();
  assert.ok(!full.functions.includes('billing-sync-mock-plan'));
  assert.ok(!Object.keys(full.hashes).some(path => /env|seed|\.test\./.test(path)));
  assert.throws(() => select(['unknown']));
});

test('standalone auth has no SQL hook, payment code or public API', () => {
  const {files,lock} = assemble(['auth']);
  assert.deepEqual(lock.migrations, []);
  assert.deepEqual(lock.functions, ['auth-change-pending-email']);
  assert.match(files.get('core.config.toml'), /enabled = false/);
  assert.doesNotMatch([...files.keys()].join(' '), /billing|yookassa|public-api/);
  assert.ok(files.has('templates/email-code.html'));
});

function withSecurity() {
  const { modules } = JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.12.json', import.meta.url), 'utf8'));
  return assemble(modules).lock;
}

test('account security is optional and upgrades existing installations without changing auth alone', () => {
  const security = '20261229190000_account_security.sql';
  const base = assemble(['auth']).lock;
  const { files, lock: secured } = assemble(['account-security']);
  assert.doesNotMatch(assemble(['auth']).files.get('core.config.toml'), /auth\.mfa/);
  assert.match(files.get('core.config.toml'), /\[auth\.mfa\.totp\]\nenroll_enabled = true\nverify_enabled = true/);
  assert.deepEqual(secured.modules, ['auth', 'account-security']);
  assert.deepEqual(plan(base, secured), [security]);
  const { definition: _, ...previous } = JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.11.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan(previous, assemble(previous.modules).lock), [access]);
  assert.deepEqual(plan(previous, withSecurity()), [security, access]);
});

test('billing resolves only required modules including nested shared imports', () => {
  const {lock,files} = assemble(['billing','billing']);
  assert.deepEqual(lock.modules, ['auth','workspaces','billing']);
  assert.ok(files.has('functions/_shared/yookassa-fulfill.ts'));
  assert.match(files.get('core.config.toml'), /public\/custom_access_token_hook/);
  assert.ok(!files.has('functions/public-v1/index.ts'));
  assert.deepEqual(assemble(['billing','auth']).lock, lock);
});

test('upgrade applies only new SQL and never removes modules implicitly', () => {
  const auth = assemble(['auth']).lock;
  const base = assemble(['workspaces']).lock;
  const billing = assemble(['billing']).lock;
  assert.deepEqual(plan(auth,base), base.migrations);
  assert.throws(() => plan(base,billing), /Out-of-order migration 0037_atomic_payment/);
  const previous = JSON.parse(readFileSync(new URL('../supabase/releases/0.2.0-rc.5.json', import.meta.url), 'utf8'));
  const delta = ['20261225163300_workspace_roles.sql'];
  const terms = '20261225172200_plan_terms.sql';
  const prior = JSON.parse(readFileSync(new URL('../supabase/releases/0.2.0-rc.6.json', import.meta.url), 'utf8'));
  const periods = '20261225174600_subscription_periods.sql';
  const versioned = JSON.parse(readFileSync(new URL('../supabase/releases/0.2.0-rc.7.json', import.meta.url), 'utf8'));
  const jobs = '20261225181500_billing_jobs.sql';
  const prepaid = JSON.parse(readFileSync(new URL('../supabase/releases/0.2.0-rc.8.json', import.meta.url), 'utf8'));
  const operations = '20261228120000_operations.sql';
  const security = '20261229190000_account_security.sql';
  assert.deepEqual(plan(prepaid, withSecurity()), [jobs, operations, security, access]);
  assert.deepEqual(plan(versioned, withSecurity()), [periods, jobs, operations, security, access]);
  assert.deepEqual(plan(prior, withSecurity()), [terms, periods, jobs, operations, security, access]);
  assert.deepEqual(plan(previous, withSecurity()), [...delta, terms, periods, jobs, operations, security, access]);
  const last = JSON.parse(readFileSync(new URL('../supabase/releases/0.2.0-rc.10.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan(last, withSecurity()), [operations, security, access]);
  assert.deepEqual(plan(billing, assemble(['operations']).lock), [operations, access]);
  const updated = assemble(last.modules).lock.hashes;
  assert.deepEqual(Object.keys(updated).sort(), Object.keys(last.hashes).sort());
  assert.deepEqual(Object.keys(updated).filter(key => updated[key] !== last.hashes[key]).sort(),
    ['functions/_shared/yookassa-fulfill.ts', 'functions/_shared/yookassa.ts']);
  const workspace = { ...base, version: previous.version, manifest: previous.manifest,
    migrations: previous.definition.modules.workspaces.migrations,
    hashes: Object.fromEntries(Object.entries(base.hashes).filter(([name]) => name !== 'migrations/' + delta[0])) };
  assert.deepEqual(plan(workspace,base), delta);
  assert.deepEqual(plan(workspace,billing), ['0037_atomic_payment.sql', ...delta, terms, periods, jobs]);
  assert.deepEqual(plan(billing,billing), []);
  assert.throws(() => plan(billing,base), /removal/);
  assert.throws(() => plan({...base,migrations:[]},billing));
});

test('verified payment response update changes two shared functions without SQL', () => {
  const snapshot = n => JSON.parse(readFileSync(
    new URL('../supabase/releases/0.2.0-rc.' + n + '.json', import.meta.url), 'utf8'));
  const { definition: oldSpec, ...old } = snapshot(16);
  const { definition: newSpec, ...next } = snapshot(17);
  assert.deepEqual(plan(old, next), []);
  assert.deepEqual(newSpec, { ...oldSpec, version: next.version });
  const expected = structuredClone(old.hashes);
  for (const file of ['functions/_shared/yookassa.ts', 'functions/_shared/yookassa-fulfill.ts']) {
    assert.ok(expected[file] && next.hashes[file]);
    assert.notEqual(expected[file], next.hashes[file]);
    expected[file] = next.hashes[file];
  }
  assert.deepEqual(next.hashes, expected);
});

for (const [from, to] of [[9, 10], [18, 19]]) {
  test(`SDK update from rc.${from} to rc.${to} preserves the entire server bundle`, () => {
    const release = rc => JSON.parse(readFileSync(
      new URL(`../supabase/releases/0.2.0-rc.${rc}.json`, import.meta.url), 'utf8'));
    const { definition: oldSpec, ...previous } = release(from);
    const { definition: newSpec, ...next } = release(to);
    assert.deepEqual(newSpec, { ...oldSpec, version: `0.2.0-rc.${to}` });
    assert.notEqual(previous.manifest, next.manifest);
    assert.deepEqual(plan(previous, next), []);
    assert.deepEqual(next, { ...previous, version: `0.2.0-rc.${to}`, manifest: next.manifest });
    assert.throws(() => plan(next, previous), /Downgrade/);
  });
}

test('reject drift, downgrade and out of order files', () => {
  const old = assemble(['workspaces']).lock;
  const next = structuredClone(old);
  const added = '20990101000000_sample.sql';
  next.migrations.push(added);
  assert.deepEqual(upgrade(old,next),[added]);
  assert.throws(() => upgrade(old,{...next,version:'0.0.1'}), /Downgrade/);
  next.migrations.pop();
  next.migrations.push('0020_sample.sql');
  assert.throws(() => upgrade(old,next), /Out-of-order/);
  next.hashes['migrations/0000_core.sql'] = 'edited';
  assert.throws(() => upgrade(old,next), /Changed migration/);
});

test('product CI checks its own required capabilities against package metadata', () => {
  const server = verify();
  const { lock } = assemble(['billing']);
  checkInstall(server,lock,['auth','billing']);
  assert.throws(() => checkInstall(server,lock,['public-api']), /Missing/);
  assert.throws(() => checkInstall(server,{...lock,version:'0.0.1'},[]), /versions/);
  delete lock.hashes['functions/yookassa-webhook/index.ts'];
  assert.throws(() => checkInstall(server,lock,[]));
});
