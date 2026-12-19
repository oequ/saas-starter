// Deno test without network permissions. Real Edge handlers + Supabase SDK, simulated HTTP.
import assert from 'node:assert/strict';

Deno.test('checkout, verified fulfillment, retry, polling and isolated failure traces', async () => {
  const handlers: Array<(req: Request) => Promise<Response>> = [];
  const env = {
    SUPABASE_URL: 'http://localhost:54321', SUPABASE_ANON_KEY: 'private-anon',
    SUPABASE_SERVICE_ROLE_KEY: 'private-role', YOOKASSA_SHOP_ID: 'private-shop',
    YOOKASSA_SECRET_KEY: 'private-key',
  };
  let id = 'private-payment';
  const org = 'private-org';
  const requestId = '019a689c-8df0-72a1-b736-5d4cb438b343';
  const original = {fetch, serve: Deno.serve, env: Deno.env, info: console.info, warn: console.warn};
  const logs: string[] = [];
  const capture = (s: string) => logs.push(s);
  let status = 'succeeded', fail = '', recorded = false, applies = 0, invoices = 0;
  let metadata: Record<string, string> = {};
  const reply = (data: unknown, status = 200) =>
    Response.json(data, {status, headers: {'sb-request-id': requestId}});
  const error = () => reply({message:'private-failure', description:'private-error'}, 503);
  try {
    Object.assign(Deno, {
      serve: (fn: typeof handlers[number]) => handlers.push(fn),
      env: {get: (name: keyof typeof env) => env[name]},
    });
    Object.assign(console, {info: capture, warn: capture});
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      switch (path) {
        case '/auth/v1/user': return reply({id:'private-user'});
        case '/rest/v1/organization_members': return reply([{role:'owner'}]);
        case '/v3/payments':
          if (fail === 'create') return error();
          metadata = (await req.json()).metadata;
          return reply({id, metadata, confirmation:{confirmation_url:'https://private.invalid'}});
        case '/v3/payments/' + id:
          if (fail === 'verify') return error();
          return reply({id, metadata, paid:status === 'succeeded', status, amount:{value:'2490.00',currency:'RUB'}});
        case '/rest/v1/rpc/apply_yookassa_payment_once': {
          const args = await req.json();
          assert.deepEqual(args,{p_organization_id:org,p_plan_id:'pro',p_payment_id:id});
          if (fail === 'subscription') return error();
          if (fail === 'legacy') return reply({result:'needs_review'});
          if (fail === 'malformed') return reply({});
          const result = recorded ? 'duplicate' : 'applied';
          if (!recorded) applies++;
          recorded = true;
          return reply({result,period_end:'2027-01-18T00:00:00Z'});
        }
        case '/rest/v1/rpc/upsert_organization_invoice':
          if (fail === 'invoice') return error();
          invoices++;
          return reply(null);
        default: throw Error('Unexpected request');
      }
    };
    await import('../supabase/functions/billing-yookassa-checkout/index.ts');
    await import('../supabase/functions/yookassa-webhook/index.ts');
    await import('../supabase/functions/billing-yookassa-payment-status/index.ts');
    const call = async (index: number, body: unknown, expected = 200) => {
      const offset = logs.length;
      const response = await handlers[index](new Request('http://localhost', {
        method:'POST', headers:{authorization:'Bearer private-token'}, body: JSON.stringify(body),
      }));
      const data = await response.json();
      const events = logs.slice(offset).map(s => JSON.parse(s));
      assert.equal(response.status, expected, JSON.stringify({events,data}));
      assert.equal(new Set(events.map(e => e.attemptId)).size,1);
      assert.equal(events.at(-1).status,expected);
      if (expected === 500) {
        assert.equal(data.attempt_id, events.at(-1).attemptId);
        assert.doesNotMatch(JSON.stringify(data), /private/);
      }
      return {data, events, last:events.at(-1)};
    };
    const checkout = {organization_id:org,plan_id:'pro'};
    const webhook = {event:'payment.succeeded',object:{id,metadata:{org_id:'forged'}}};
    const poll = {organization_id:org,payment_id:id};
    const created = await call(0, checkout);
    const key = created.data.operation_id;
    assert.match(key,/^[a-f0-9]{32}$/);
    assert.equal(created.last.operationId,key);
    status = 'pending';
    assert.equal((await call(2,poll)).data.outcome,'pending');
    status = 'canceled';
    assert.equal((await call(2,poll)).data.outcome,'canceled');
    assert.equal((await call(2,{...poll,organization_id:'other'},403)).last.stage,'ownership');
    assert.equal(recorded,false);
    status = 'succeeded';
    fail = 'verify';
    const failed = await call(1,webhook,500);
    assert.equal(failed.last.verified,false);
    assert.equal(failed.last.operationId,key);
    assert.equal(failed.last.stage,'verify');
    assert.ok(failed.events.some(e=>e.result==='provider_error' && e.status===503));
    fail = 'subscription';
    const rollback = await call(1,webhook,500);
    assert.equal(rollback.last.stage,'subscription');
    assert.ok(rollback.events.some(e=>e.stage==='subscription' && e.requestId===requestId));
    assert.equal(recorded,false);
    fail = 'invoice';
    const partial = await call(1,webhook,500);
    assert.ok(partial.events.some(e=>e.result==='applied'));
    assert.equal(partial.last.stage,'invoice');
    fail = '';
    const retry = await call(1,webhook);
    assert.equal(retry.data.idempotent,true);
    assert.ok(retry.events.some(e=>e.result==='duplicate'));
    assert.ok(!retry.events.some(e=>e.result==='applied'));
    const returned = await call(2,poll);
    assert.equal(returned.data.operation_id,key);
    assert.equal(returned.data.outcome,'fulfilled');
    assert.equal(applies,1);
    assert.equal(invoices,2);
    const attempts = [created,partial,retry,returned].map(r=>r.last);
    assert.equal(new Set(attempts.map(e=>e.attemptId)).size,4);
    assert.ok(attempts.every(e=>e.operationId===key && e.verified));
    recorded = false;
    id = 'private-second';
    const second = await call(0,checkout);
    const success = await call(1,{event:'payment.succeeded',object:{id}});
    assert.equal(success.last.operationId,second.data.operation_id);
    assert.notEqual(success.last.operationId,key);
    assert.deepEqual(success.events.filter(e=>e.result!=='started').map(e=>e.result),
      ['verified','applied','saved','completed']);
    assert.equal(applies,2);
    recorded = false;
    id = 'private-payment';
    fail = 'legacy';
    assert.ok((await call(1,webhook,500)).events.some(e=>e.result==='needs_review'));
    assert.equal((await call(2,poll,500)).last.stage,'subscription');
    fail = 'malformed';
    await call(1,webhook,500);
    assert.equal(invoices,3);
    fail = 'create';
    assert.equal((await call(0,checkout,500)).last.stage,'create');
    assert.doesNotMatch(logs.join(''), /private|forged|2490|Bearer|https?:/);
  } finally {
    globalThis.fetch = original.fetch;
    Object.assign(Deno,{serve:original.serve,env:original.env});
    Object.assign(console,{info:original.info,warn:original.warn});
  }
});
