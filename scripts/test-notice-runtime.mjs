import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorker } from './background-worker.mjs';
import { withAuthStack } from './account-runtime.mjs';
import { deliverNotice, runNoticeTask } from './notice-delivery.mjs';

await withAuthStack(async ({ sql, request }) => {
  sql(readFileSync(new URL('./test-workspace-fixtures.sql', import.meta.url), 'utf8'));
  sql(`do $$
    declare
      org constant uuid:='20000000-0000-4000-8000-000000000002';
      buyer constant uuid:='10000000-0000-4000-8000-000000000004';
      ord uuid;
    begin
      perform set_config('request.jwt.claim.sub',buyer::text,true);
      insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats)
        values('personal',1,'Personal',17000,'RUB',720,5);
      ord:=(public.open_plan_order(org,'personal',1)->>'order_id')::uuid;
      perform public.settle_plan_order(ord,'only-payment',org,buyer,'personal',17000,'RUB');
      perform public.settle_plan_order(ord,'only-payment',org,buyer,'personal',17000,'RUB');
    end $$;`);
  const rpc = (name, args) => {
    if (name === 'claim_notice')
      return JSON.parse(sql("set role service_role; select coalesce(public.claim_notice(),'null'::jsonb)"));
    if (name === 'reserve_notice') return sql('set role service_role; select public.reserve_notice()') || null;
    assert.match(args.p_token, /^[0-9a-f-]{36}$/);
    if (name === 'dispatch_notice')
      return JSON.parse(sql(`set role service_role; select coalesce(public.dispatch_notice('${args.p_token}'),'null'::jsonb)`));
    assert.equal(name, 'finish_notice');
    assert.ok(['accepted', 'failed', 'unknown'].includes(args.p_result));
    return sql(`set role service_role; select public.finish_notice('${args.p_token}','${args.p_result}')`) === 't';
  };
  const submit = async ({ to, subject, text }) => {
    assert.equal(to, 'drew@example.invalid');
    const res = await request('http://mail:8025/api/v1/send', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ From: { Email: 'service@example.invalid' }, To: [{ Email: to }], Subject: subject, Text: text }),
    });
    return res.ok ? 'accepted' : 'unknown';
  };
  // Lose the first lease before dispatch and let another worker finish the job.
  const expired = rpc('reserve_notice', {});
  assert.ok(expired);
  sql("update private.work_queue set expires_at=now()-interval '2 minutes' where state='leased'");
  assert.equal(await runNoticeTask(rpc, submit), 'empty');
  sql("update private.work_queue set due_at=now() where state='ready'");
  const activity = [];
  let injected = false;
  const worker = createWorker({
    runBilling: limit => Number(sql(`select private.run_billing_jobs(${limit})`)),
    notices: {
      rpc(name, args) {
        if (!injected) {
          injected = true;
          throw new Error('simulated RPC outage');
        }
        return rpc(name, args);
      },
      send: submit,
    },
    idleMs: 100, busyMs: 10, maxBackoffMs: 150,
    onEvent(event) {
      activity.push(event);
      if (event.result === 'accepted') void worker.stop();
    },
  });
  const timeout = setTimeout(() => { void worker.stop(); }, 12000);
  try { await worker.start(); } finally { clearTimeout(timeout); }
  assert.equal(worker.status().state, 'stopped');
  assert.deepEqual(activity.filter(e => e.lane === 'notices').map(e => e.result), ['error','accepted']);
  assert.ok(activity.some(e => e.lane === 'billing' && e.result !== 'error'));
  assert.doesNotMatch(JSON.stringify(activity), /example|drew|outage|payment_confirmed/);
  console.log('Background polling recovered after an RPC outage and stopped after acknowledgement');
  assert.equal(rpc('dispatch_notice', { p_token: expired }), null);
  assert.equal(await deliverNotice(rpc, submit), 'empty');
  const box = await (await request('http://mail:8025/api/v1/messages')).json();
  assert.equal(box.total, 1);
  const [msg] = box.messages;
  assert.equal(msg.Subject, 'Платёж подтверждён');
  assert.deepEqual(msg.To.map(x => x.Address), ['drew@example.invalid']);
  assert.equal((msg.Cc ?? []).length + (msg.Bcc ?? []).length, 0);
  sql(`select private.notify_buyer('20000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000004','renewal_failed',gen_random_uuid())`);
  assert.equal(await deliverNotice(rpc, () => { throw new Error('lost response'); }), 'unknown');
  assert.equal(await deliverNotice(rpc, submit), 'empty');
  // Mail capture accepted a second event but the process died before acknowledgement.
  sql(`select private.notify_buyer('20000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000004','renewal_failed',gen_random_uuid())`);
  let accepted = false;
  const crash = (name, args) => {
    if (name === 'finish_notice') {
      accepted = args.p_result === 'accepted';
      throw new Error('stopped');
    }
    return rpc(name, args);
  };
  await assert.rejects(runNoticeTask(crash, submit), /stopped/);
  assert.ok(accepted);
  sql("update private.work_queue set expires_at=now()-interval '6 minutes' where state='sending'");
  assert.equal(await runNoticeTask(rpc, submit), 'empty');
  assert.equal(sql("select count(*) from private.work_queue where state='unknown'"), '2');
  const final = await (await request('http://mail:8025/api/v1/messages')).json();
  assert.equal(final.total, 2);
  assert.equal(final.messages.filter(m => m.Subject === 'Не удалось продлить подписку').length, 1);
  console.log('One receipt, one recipient, no replay after lost response or worker crash');
}, ['work-queue','public-api','account-security']);
