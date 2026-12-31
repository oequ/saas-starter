import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { withAuthStack } from './account-runtime.mjs';
import { modules, plan, verify } from './core-server.mjs';
import { recoveryLink } from './test-account-runtime.mjs';

const { definition: currentDefinition, ...current } = verify();
for (const rc of [14, 19]) {
  const { definition, ...previous } = JSON.parse(readFileSync(
    new URL(`../supabase/releases/0.2.0-rc.${rc}.json`, import.meta.url), 'utf8'));
  const pending = plan(previous, current);
  assert.ok(pending.includes('20261231071100_trace_reviews.sql'));

  await withAuthStack(async ({ apiFetch, request, sql, upgrade }) => {
    const client = createClient('http://app.invalid', 'test', {
      global: { fetch: apiFetch },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const credentials = { email: randomUUID()+'@example.invalid', password: randomBytes(20).toString('hex') };
    // This stack connects to PostgREST directly without an API-key gateway.
    const response = await apiFetch('http://app.invalid/rest/v1/rpc/get_current_legal_document_versions', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(response.status, 200);
    const versions = await response.json();
    assert.ok(versions.terms && versions.privacy);
    const registered = await client.auth.signUp({ ...credentials, options: {
      data: { gorecore_legal_acceptance: versions },
    } });
    assert.ok(!registered.error);
    assert.equal(registered.data.session, null);
    assert.equal((await client.auth.signInWithPassword(credentials)).data.session, null);
    const confirmation = await request(await recoveryLink(request, credentials.email));
    assert.ok([302, 303].includes(confirmation.status));
    const login = await client.auth.signInWithPassword(credentials);
    assert.ok(login.data.session);
    const org = await client.rpc('create_organization', { p_name: 'Sample', p_slug: 'sample-account' });
    assert.ok(org.data?.id);
    const projection = () => sql("select pg_get_functiondef('private.operations_items(uuid,text,uuid)'::regprocedure)");
    const before = projection();
    const applied = () => Number(sql('select count(*) from supabase_migrations.schema_migrations'));
    assert.equal(applied(), previous.migrations.length);
    // A rejected history write must roll back DDL and allow the same runner to retry.
    sql("alter table supabase_migrations.schema_migrations add constraint reject_test_version check (version <> '20261231071100')");
    assert.throws(upgrade);
    assert.equal(applied(), previous.migrations.length);
    assert.equal(projection(), before);
    sql('alter table supabase_migrations.schema_migrations drop constraint reject_test_version');
    assert.deepEqual(upgrade(), pending);
    assert.deepEqual(upgrade(), []);
    assert.equal(applied(), current.migrations.length);
    assert.notEqual(projection(), before);
    assert.equal(sql("select to_regprocedure('public.operations_health(uuid)') is not null"), 't');
    const found = await client.from('organizations').select('id').eq('id',org.data.id).single();
    assert.equal(found.data?.id, org.data.id);
    assert.equal((await client.auth.getUser()).data.user?.id, login.data.user.id);
    console.log('Email confirmation, workspace and session survived the upgrade from', previous.version);
  }, Object.keys(modules), { upgradeFrom: previous, requireConfirmation: true, trackMigrations: true });
}
