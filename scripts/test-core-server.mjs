import { checkInstall } from './check-core-install.mjs';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assemble, plan, select, upgrade, verify } from './core-server.mjs';

test('standalone browser and edge clients share the same diagnostics policy', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const file = 'functions/_shared/request-diagnostics.ts';
  assert.equal(read('supabase/' + file), read('libs/data-access-supabase/src/lib/request-diagnostics.ts'));
  assert.ok(assemble(['auth']).files.has(file));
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
  assert.deepEqual(plan(prepaid, verify()), [jobs]);
  assert.deepEqual(plan(versioned, verify()), [periods, jobs]);
  assert.deepEqual(plan(prior, verify()), [terms, periods, jobs]);
  assert.deepEqual(plan(previous, verify()), [...delta, terms, periods, jobs]);
  const workspace = { ...base, version: previous.version, manifest: previous.manifest,
    migrations: previous.definition.modules.workspaces.migrations,
    hashes: Object.fromEntries(Object.entries(base.hashes).filter(([name]) => name !== 'migrations/' + delta[0])) };
  assert.deepEqual(plan(workspace,base), delta);
  assert.deepEqual(plan(workspace,billing), ['0037_atomic_payment.sql', ...delta, terms, periods, jobs]);
  assert.deepEqual(plan(billing,billing), []);
  assert.throws(() => plan(billing,base), /removal/);
  assert.throws(() => plan({...base,migrations:[]},billing));
});

test('workspace SDK update from rc.9 to rc.10 preserves the entire server bundle', () => {
  const release = rc => JSON.parse(readFileSync(
    new URL(`../supabase/releases/0.2.0-rc.${rc}.json`, import.meta.url), 'utf8'));
  const { definition: oldSpec, ...previous } = release(9);
  const { definition: newSpec, ...next } = release(10);
  assert.deepEqual(newSpec, { ...oldSpec, version: '0.2.0-rc.10' });
  assert.notEqual(previous.manifest, next.manifest);
  assert.deepEqual(plan(previous, next), []);
  assert.deepEqual(next, { ...previous, version: '0.2.0-rc.10', manifest: next.manifest });
  assert.throws(() => plan(next, previous), /Downgrade/);
});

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
