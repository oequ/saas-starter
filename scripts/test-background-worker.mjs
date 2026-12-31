import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from './background-worker.mjs';

const timing = { idleMs: 100, busyMs: 10, maxBackoffMs: 400 };
const mail = {
  id: 'opaque', token: 'job-token', kind: 'payment_confirmed',
  recipient: 'sample@example.invalid', revision: 1,
};

test('a worker must opt in to valid adapters and bounded polling', () => {
  for (const invalid of [{}, { notices: {} }, { runBilling: true }, { notices: null }])
    assert.throws(() => createWorker(invalid), TypeError);
  for (const invalid of [{idleMs:0},{busyMs:NaN},{batchSize:101},{batchSize:1.5},{maxBackoffMs:99}])
    assert.throws(() => createWorker({ runBilling: () => 0, ...invalid }), RangeError);
});

test('a blocked transport does not hold billing or start a second send', { timeout: 3000 }, async () => {
  let release, claims = 0, batches = 0, accepted = false;
  const blocked = new Promise(resolve => { release = resolve; });
  const worker = createWorker({
    ...timing,
    runBilling: () => { batches++; return 0; },
    notices: {
      rpc(name, args) {
        if (name === 'reserve_notice') { claims++; return mail.token; }
        if (name === 'dispatch_notice') return mail;
        accepted = args.p_result === 'accepted';
        return true;
      },
      async send() { await blocked; return 'accepted'; },
    },
    onEvent(event) {
      if (event.lane === 'billing' && batches === 2) {
        void worker.stop();
        release();
      }
    },
  });
  await worker.start();
  assert.equal(claims, 1);
  assert.equal(batches, 2);
  assert.equal(accepted, true);
});
test('one start, one in-flight job per lane and a draining stop', { timeout: 3000 }, async () => {
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  let calls = 0;
  let sends = 0;
  let ack;
  const worker = createWorker({
    ...timing, batchSize: 2,
    runBilling: async limit => { calls++; await blocked; return limit; },
    notices: {
      rpc(name, args) {
        if (name === 'reserve_notice') return mail.token;
        if (name === 'dispatch_notice') return mail;
        ack = args;
        return true;
      },
      async send() { sends++; void worker.stop(); await blocked; return 'accepted'; },
    },
  });
  const first = worker.start();
  assert.equal(first, worker.start());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(worker.status().state, 'stopping');
  assert.equal(ack, undefined);
  assert.ok(worker.status().lanes.notices.activeSince);
  release();
  await worker.stop();
  assert.equal(calls, 1);
  assert.equal(sends, 1);
  assert.deepEqual(ack, { p_token:mail.token, p_result:'accepted' });
  assert.equal(worker.status().lanes.billing.count, 2);
  assert.equal(worker.status().state, 'stopped');
  assert.throws(() => worker.start(), /stopped/);
});

test('empty polls keep running, repeated failures back off, recovery resets the delay', { timeout: 4000 }, async () => {
  const events = [];
  let tick = 0;
  const worker = createWorker({
    ...timing, batchSize: 5,
    runBilling() {
      tick++;
      if (tick === 1) return 0;
      if (tick === 2) throw new Error('confidential');
      if (tick === 3) return 6;
      return 1;
    },
    onEvent(event) {
      events.push(event);
      if (events.length === 4) void worker.stop();
      if (tick === 1) return Promise.reject(new Error('observer'));
      throw new Error('observer');
    },
  });
  await worker.start();
  assert.deepEqual(events.map(e => e.result), ['empty','error','error','processed']);
  assert.deepEqual(events.map(e => e.consecutiveErrors), [0,1,2,0]);
  const [idle, first, second, busy] = events.map(e => e.nextPollMs);
  assert.equal(idle, 100);
  assert.ok(first >= 150 && first <= 200);
  assert.ok(second >= 300 && second <= 400);
  assert.equal(busy, 10);
  assert.doesNotMatch(JSON.stringify(events), /confidential|observer/);
});

test('stop interrupts idle sleep and can prevent the initial claim', {timeout: 2000}, async () => {
  let count = 0;
  for (const skip of [true,false]) {
    const worker = createWorker({runBilling() { count++; return 0; }, idleMs: 60000});
    const pending = worker.start();
    if (!skip) await new Promise(resolve => setImmediate(resolve));
    await worker.stop();
    await pending;
    assert.equal(worker.status().state, 'stopped');
    assert.equal(count, skip ? 0 : 1);
  }
  const worker = createWorker({runBilling: () => 0});
  await worker.stop();
  assert.throws(() => worker.start(), /stopped/);
});

test('ambiguous delivery and lost acknowledgement never cause a direct send retry', {timeout: 4000}, async () => {
  for (const crash of [false,true]) {
    const events = [];
    let claims = 0, sends = 0, ack;
    const worker = createWorker({
      ...timing,
      notices: {
        rpc(name, args) {
          if (name === 'reserve_notice') return ++claims === 1 ? mail.token : null;
          if (name === 'dispatch_notice') return mail;
          ack = args.p_result;
          if (crash) throw new Error(mail.recipient);
          return true;
        },
        send() {
          sends++;
          if (crash) return 'accepted';
          throw new Error(mail.token);
        },
      },
      onEvent(event) { events.push(event); if (events.length === 2) void worker.stop(); },
    });
    await worker.start();
    assert.equal(sends, 1);
    assert.equal(ack, crash ? 'accepted' : 'unknown');
    assert.deepEqual(events.map(e => e.result), [crash ? 'error' : 'unknown','empty']);
    assert.doesNotMatch(JSON.stringify([events, worker.status()]), /example|job-token|opaque|payment_confirmed/);
  }
});
