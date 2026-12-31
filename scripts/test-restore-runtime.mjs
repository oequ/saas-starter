import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { withAuthStack } from './account-runtime.mjs';
import { modules, verify } from './core-server.mjs';
import { recoveryLink } from './test-account-runtime.mjs';

await withAuthStack(async ({ apiFetch, request, sql, restore, anonKey }) => {
  const host = 'http://gateway:8000';
  const orgs = '/rest/v1/organizations?select=id';
  assert.equal((await request(host + orgs)).status, 401);
  assert.equal((await request(host + '/auth/v1/health')).status, 401);
  console.log('Gateway rejects requests without an API key');
  async function register() {
    const client = createClient(host, anonKey, { global: { fetch: apiFetch },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
    const versions = await client.rpc('get_current_legal_document_versions');
    assert.ok(versions.data?.terms && versions.data.privacy);
    const credentials = { email: randomUUID()+'@example.invalid', password: randomBytes(22).toString('hex') };
    const signup = await client.auth.signUp({ ...credentials, options: {
      data: { gorecore_legal_acceptance: versions.data },
    } });
    assert.ok(!signup.error && !signup.data.session);
    const link = await recoveryLink(request, credentials.email);
    assert.ok(link.startsWith(host + '/auth/v1/verify?'));
    assert.ok([302,303].includes((await request(link)).status));
    const { data: { session } } = await client.auth.signInWithPassword(credentials);
    assert.ok(session);
    const { data } = await client.rpc('create_organization', { p_name:'Workshop', p_slug:'example-'+randomUUID().slice(0,8) });
    assert.match(data?.id, /^[a-f0-9-]{36}$/);
    return { client, id:data.id, headers:{ apikey:anonKey, authorization:'Bearer '+session.access_token } };
  }
  const first = await register();
  const second = await register();
  async function visible(endpoint, actor) {
    const result = await request(endpoint, { headers:actor.headers });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), [{ id: actor.id }]);
  }
  for (const actor of [first, second]) await visible(host + orgs, actor);
  console.log('Confirmed two users and separate workspace reads through the gateway');
  assert.ok(!(await second.client.auth.signOut({ scope:'local' })).error);
  assert.equal((await request(host + orgs, { headers:second.headers })).status, 401);
  const started = Date.now();
  const read = await restore();
  assert.equal(Number(read('select count(*) from supabase_migrations.schema_migrations')),verify().migrations.length);
  assert.equal(read('select count(*) from auth.users'), '2');
  assert.equal(read('select count(*) from public.organizations'), '2');
  assert.equal(read("select has_table_privilege('authenticated','private.work_queue','select')"), 'f');
  const endpoint = 'http://snapshot:3000/organizations?select=id';
  await visible(endpoint, first);
  assert.equal((await request(endpoint, { headers:second.headers })).status,401);
  assert.equal(sql('select count(*) from public.organizations'), '2');
  console.log('Restored data, access policies and pre-backup revocation verified in',Date.now()-started,'ms');
}, Object.keys(modules), { gateway:true, requireConfirmation:true, trackMigrations:true });
