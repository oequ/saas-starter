// Deno test without network permissions. Real Edge handlers + Supabase SDK, simulated HTTP.
import assert from 'node:assert/strict';
import renewal from './renewal-payment.json' with {type:'json'};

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
  let versioned = false, settled = 0;
  const reviews = new Set<string>();
  let amount = '2490.00';
  let providerOverrides: Record<string, unknown> = {};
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
        case '/rest/v1/rpc/open_plan_order': {
          const args = await req.json();
          if (fail === 'change') return reply({ result:'needs_review', queued:true });
          if (!versioned) return reply(null);
          if (args.p_revision !== 2) return reply({code:'22023'},400);
          assert.deepEqual(args,{p_org:org,p_plan:'studio',p_revision:2});
          return reply({order_id:'private-order',plan_key:'studio',revision:2,amount_minor:12345,currency:'RUB'});
        }
        case '/v3/payments':
          if (fail === 'create') return error();
          if (versioned) {
            const body = await req.json();
            metadata = body.metadata;
            amount = body.amount.value;
            assert.equal(amount,'123.45');
            assert.equal(metadata.order_id,'private-order');
          } else {
            metadata = (await req.json()).metadata;
          }
          return reply({id, metadata, confirmation:{confirmation_url:'https://private.invalid'}});
        case '/v3/payments/' + id:
          if (fail === 'verify') return error();
          assert.equal(req.method,'GET');
          if (id === renewal.id) return reply(renewal);
          return reply({id, metadata, paid:status === 'succeeded', status, amount:{value:amount,currency:'RUB'}, ...providerOverrides});
        case '/v3/refunds/refund-a':
        case '/v3/refunds/refund-b':
          assert.equal(req.method,'GET');
          return reply({ id:path.split('/').pop(),payment_id:id,status: fail === 'unverified' ? 'pending' : 'succeeded',
            amount:{value:path.endsWith('a')?'123.45':'2.00',currency:'RUB'} });
        case '/rest/v1/rpc/record_billing_review': {
          if (fail === 'review') return error();
          const a = await req.json();
          assert.equal(a.p_org,id===renewal.id ? renewal.metadata.org_id : org);
          assert.equal(a.p_payment,id);
          assert.equal(a.p_currency,'RUB');
          assert.equal(a.p_kind, a.p_reference===id ? 'automatic':'refund');
          assert.equal(a.p_minor,a.p_reference==='refund-b'?200:12345);
          const duplicate=reviews.has(a.p_reference);
          reviews.add(a.p_reference);
          return reply({ result:'needs_review', queued:true, duplicate });
        }
        case '/rest/v1/rpc/commit_billing_payment': {
          const args = await req.json();
          if (args.p_order !== null) {
            assert.deepEqual(args, {p_order:'private-order',p_payment:id,p_org:org,p_buyer:'private-user',
              p_plan:'studio',p_amount:12345,p_currency:'RUB',p_created_at:null});
            return reply({result:settled++ ? 'duplicate':'applied',period_end:'2027-01-18T00:00:00Z'});
          }
          assert.deepEqual(args,{p_org:org,p_plan:'pro',p_payment:id,p_amount:249000,p_currency:'RUB',
            p_order:null,p_buyer:null,p_created_at:null});
          if (fail === 'subscription') return error();
          if (fail === 'legacy') return reply({result:'needs_review'});
          if (fail === 'malformed') return reply({});
          const result = recorded ? 'duplicate' : 'applied';
          if (!recorded) applies++;
          recorded = true;
          return reply({result,period_end:'2027-01-18T00:00:00Z'});
        }
        case '/rest/v1/rpc/finish_billing_invoice':
          assert.deepEqual(await req.json(),{p_org:org,p_payment:id});
          if (fail === 'deferred') return reply(false);
          if (fail === 'invoice') return error();
          invoices++;
          return reply(true);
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
    providerOverrides = {id:'private-wrong'};
    assert.equal((await call(2,poll,500)).last.verified,false);
    providerOverrides = {status:'waiting_for_capture', paid:true};
    assert.equal((await call(2,poll)).data.outcome,'pending');
    for (providerOverrides of [
      {status:'unexpected'}, {status:'succeeded',paid:'false'}, {status:'succeeded',paid:false},
      {status:'succeeded',paid:true,amount:{value:'2490',currency:'RUB'}},
    ]) {
      assert.equal((await call(1,webhook,500)).last.verified,false);
      assert.equal((await call(2,poll,500)).last.verified,false);
    }
    providerOverrides = {};
    assert.equal(applies,0);
    assert.equal(invoices,0);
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
    fail='deferred';
    assert.equal((await call(1,webhook,500)).last.stage,'invoice');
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
    versioned = true;
    fail = '';
    const request = {...checkout,plan_id:'studio',revision:2,amount_minor:1};
    await call(0,{...request,revision:1},409);
    assert.equal((await call(0,request)).data.amount_rub,123.45);
    const saved=invoices;
    fail='invoice';
    assert.equal((await call(1,webhook,500)).last.stage,'invoice');
    fail='';
    assert.equal((await call(1,webhook)).data.idempotent,true);
    assert.equal(invoices,saved+1);
    fail='change';
    assert.equal((await call(0,request,409)).data.outcome,'needs_review');
    const refund = { event:'refund.succeeded', object:{id:'refund-a', payment_id:'forged',amount:{value:'0.01'}} };
    fail='unverified';
    await call(1,refund,500);
    fail='review';
    await call(1,refund,500);
    assert.equal(reviews.size,0);
    fail='';
    assert.equal((await call(1,refund)).data.idempotent,false);
    assert.equal((await call(1,refund)).data.idempotent,true);
    assert.equal((await call(1,{event:'refund.succeeded',object:{id:'refund-b'}})).data.needs_review,true);
    // The same verified GET exercises the isolated SQL rehearsal. Here the
    // shipping handlers must only create a review, even on duplicate delivery.
    id=renewal.id;
    const auto = {event:'payment.succeeded',object:{id,metadata:{billing_mode:'manual'}}};
    fail='verify';
    assert.equal((await call(1,auto,500)).last.verified,false);
    fail='';
    assert.equal((await call(1,auto)).data.needs_review,true);
    assert.equal((await call(1,auto)).data.idempotent,true);
    const checked=await call(2,{organization_id:renewal.metadata.org_id,payment_id:id});
    assert.equal(checked.data.outcome,'needs_review');
    assert.equal(checked.data.fulfilled,false);
    assert.equal(reviews.size,3);
    assert.equal(invoices,saved+1);
    metadata.billing_mode='manual';
    id='private-payment';
    amount = '123.45x';
    await call(1,webhook,500);
    assert.equal(settled,2);
    for (const line of logs) {
      assert.doesNotMatch(line, /private|forged|Bearer|https?:/);
      // A generated operation id can contain the same digits as a price.
      const { operationId, attemptId, requestId, at, elapsedMs, ...fields } = JSON.parse(line);
      if (operationId !== null) assert.match(operationId,/^[0-9a-f]{32}$/);
      for (const uuid of [attemptId,requestId]) {
        if (uuid != null) assert.match(uuid,/^[0-9a-f-]{36}$/);
      }
      assert.ok(Number.isFinite(Date.parse(at)) && Number.isInteger(elapsedMs));
      assert.ok(Object.keys(fields).every(k=>['event','route','verified','stage','result','status'].includes(k)));
      assert.doesNotMatch(JSON.stringify(fields), /2490|123\.45|12345|249000/);
    }
  } finally {
    globalThis.fetch = original.fetch;
    Object.assign(Deno,{serve:original.serve,env:original.env});
    Object.assign(console,{info:original.info,warn:original.warn});
  }
});
