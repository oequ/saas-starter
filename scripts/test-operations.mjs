import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { endpoint, execute } from './operations.mjs';

const input = {
  org: randomUUID(),
  id: randomUUID(),
  kind: 'user',
  action: 'request_suspend',
  revision: 'member:1:0',
  reason: 'security_review',
  request: randomUUID(),
};

test('planning is read-only and uses the exact scope and revision', async () => {
  const calls = [];
  const rpc = (name, args) => {
    calls.push({ name, args });
    return { items: [{ revision: input.revision, actions: [input.action] }] };
  };
  const draft = await execute('plan', input, rpc);
  assert.equal(draft.result, 'planned');
  assert.deepEqual(calls, [
    { name: 'operations_read', args: { org: input.org, id: input.id, kind: 'user' } },
  ]);
  assert.equal((await execute('plan', { ...input, revision: 'old' }, rpc)).result, 'conflict');
  await assert.rejects(
    execute('plan', input, () => ({ items: [] })),
    /forbidden/,
  );
  await assert.rejects(
    execute('plan', input, () => ({ items: [{ revision: input.revision, actions: [] }] })),
    /forbidden/,
  );
  assert.equal(
    calls.some((c) => c.name === 'operations_command'),
    false,
  );
});

test('diagnosis uses one scoped read and returns no additional case data', async () => {
  const org = randomUUID(), id = randomUUID();
  const calls = [];
  const rpc = (name, args) => {
    calls.push({ name, args });
    return { trace: { next: 'verify_payment' }, items: ['private'] };
  };
  assert.deepEqual(await execute('trace', { org, kind: 'payment', id }, rpc), { next: 'verify_payment' });
  await execute('trace', { org, kind: 'order', id }, rpc);
  await execute('health', { org }, rpc);
  for (const invalid of [{ org }, { org, kind: 'user', id }, { org, kind: 'payment', id, action: 'approve' }]) {
    await assert.rejects(execute('trace', invalid, rpc), /invalid_input/);
  }
  await assert.rejects(execute('health', { org, id }, rpc), /invalid_input/);
  assert.deepEqual(calls, [
    { name: 'operations_inspect', args: { org, kind: 'payment', id } },
    { name: 'operations_order_trace', args: { org, order: id } },
    { name: 'operations_health', args: { org } },
  ]);
});

test('reject an approval, a forged actor and incomplete commands before transport', async () => {
  const noCall = () => assert.fail('transport was called');
  for (const patch of [
    { request: null },
    { revision: '' },
    { kind: 'payment' },
    { actor: randomUUID() },
    { reason: 'other' },
    { action: 'approve', reason: 'verified' },
    { action: 'resolve', reason: 'no_further_action' },
  ]) {
    await assert.rejects(execute('apply', { ...input, ...patch }, noCall), /invalid_input/);
  }
  await assert.rejects(execute('read', { id: input.id }, noCall), /invalid_input/);
  await assert.rejects(execute('read', { kind: 'private' }, noCall), /invalid_input/);
  await assert.rejects(execute('read', { feature: 'x' }, noCall), /invalid_input/);
  await assert.rejects(execute('read', { query: ['x'] }, noCall), /invalid_input/);
  await assert.rejects(execute('read', { offset: -1 }, noCall), /invalid_input/);
  await assert.rejects(
    execute('apply', { ...input, request: [input.request] }, noCall),
    /invalid_input/,
  );
});

test('verification distinguishes a past receipt from the current state without replaying it', async () => {
  const { org, kind, id, action } = input;
  const event = randomUUID();
  const check = { org, kind, id, event, action };
  const rpc = (name, args) => {
    assert.equal(name, 'operations_read');
    assert.deepEqual(args, { org, kind, id });
    return {
      as_of: 'now',
      items: [{ status: 'restricted' }],
      history: [
        { event: randomUUID(), action: 'approve' },
        { event, action, at: 'before' },
      ],
    };
  };
  assert.deepEqual(await execute('verify', check, rpc), {
    result: 'verified',
    event,
    action,
    at: 'before',
    status: 'restricted',
    latest: false,
    as_of: 'now',
  });
  assert.deepEqual(await execute('verify', { ...check, event: randomUUID() }, rpc), {
    result: 'unverified',
  });
  assert.deepEqual(await execute('verify', check, () => ({ items: [] })), { result: 'unverified' });
  assert.deepEqual(await execute('verify', { ...check, action: 'request_restore' }, rpc), {
    result: 'unverified',
  });
});

test('retry uses the original request, no redirect and no secrets in errors', async () => {
  const env = {
    GORECORE_URL: 'https://example.invalid',
    GORECORE_PUBLIC_KEY: 'test',
    GORECORE_SESSION: 'test',
  };
  const calls = [];
  const rpc = endpoint(env, (url, opts) => {
    assert.equal(url, env.GORECORE_URL + '/rest/v1/rpc/operations_command');
    assert.equal(opts.redirect, 'error');
    calls.push(JSON.parse(opts.body));
    return new Response('untrusted upstream data', { status: 403 });
  });
  await assert.rejects(execute('apply', input, rpc), /^Error: forbidden$/);
  await assert.rejects(execute('apply', input, rpc), /^Error: forbidden$/);
  assert.equal(calls[0].p_request, input.request);
  assert.deepEqual(calls[0], calls[1]);
  assert.throws(
    () => endpoint({ ...env, GORECORE_URL: 'http://example.invalid' }),
    /configuration/,
  );
});
