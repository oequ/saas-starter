import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const metadata = new URL(import.meta.resolve('@gorecore/core/server.json'));
const server = JSON.parse(readFileSync(metadata, 'utf8'));
assert.equal(server.version, JSON.parse(readFileSync(new URL('./package.json', metadata),'utf8')).version);
import { createCore } from '@gorecore/core';
import { billing } from '@gorecore/core/billing';
import { workspaces } from '@gorecore/core/workspaces';
import { apiKeys } from '@gorecore/core/tools';
import { operations } from '@gorecore/core/operations';

assert.throws(() => createCore({ url:'', anonKey:'' }));
const config = { url: 'http://127.0.0.1:1', anonKey: 'fixture' };
const core = createCore(config);
assert.equal(core.billing, undefined);
assert.equal(core.use(billing), core.use(billing));
assert.equal(core.use(apiKeys), core.use(apiKeys));
assert.equal(core.use(operations), core.use(operations));
assert.equal(core.use(workspaces).org, core.use(workspaces).org);
const plans = await core.use(billing).listAvailablePlans();
assert.ok(plans.ok && plans.data.some(plan => plan.id === 'free'));
const alternate = createCore(config);
assert.notEqual(core.auth, alternate.auth);
assert.notEqual(core.use(billing), alternate.use(billing));
alternate.dispose();
core.dispose();
core.dispose();
assert.throws(() => core.use(workspaces), /disposed/);
await assert.rejects(import('@gorecore/core/internal'), {code:'ERR_PACKAGE_PATH_NOT_EXPORTED'});

const originalFetch = globalThis.fetch;
const requestId = '019a689c-8df0-72a1-b736-5d4cb438b343';
const failures = [];
globalThis.fetch = async () => Response.json({message:'private'}, {
  status:403, headers:{'sb-request-id':requestId},
});
const monitored = createCore({...config, onRequestFailure: event => failures.push(event)});
try {
  const client = monitored.use(({supabase}) => supabase.requireClient());
  const result = await client.from('fixture').select('id');
  assert.equal(result.status,403);
  assert.equal(failures.length,1);
  assert.equal(failures[0].service,'rest');
  assert.equal(failures[0].requestId,requestId);
  assert.equal(failures[0].status,403);
} finally {
  monitored.dispose();
  globalThis.fetch = originalFetch;
}

import { createWorker } from '@gorecore/core/worker';
let polls = 0;
const worker = createWorker({
  runBilling: () => { polls++; return 0; },
  onEvent: () => worker.stop(),
});
assert.equal(worker.status().state, 'idle');
await worker.start();
assert.equal(worker.status().state, 'stopped');
assert.equal(polls, 1);
