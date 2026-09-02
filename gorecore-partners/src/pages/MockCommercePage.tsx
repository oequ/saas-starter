import { useState } from 'react';

import { useAppState } from '../state';
import { Button, Card, Field } from '../ui/primitives';

export function MockCommercePage() {
  const { mock, engine, partners, refresh } = useAppState();
  const [code, setCode] = useState(
    engine.referralLinkFor(partners[0]?.id ?? '')?.code ?? '',
  );
  const [visitorKey, setVisitorKey] = useState('visitor-demo');
  const [customerId, setCustomerId] = useState('cus-demo-1');
  const [accountId, setAccountId] = useState('acc-demo-1');
  const [amount, setAmount] = useState('10000');
  const [refund, setRefund] = useState('4000');
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  function push(label: string, value: unknown) {
    setError(null);
    setLog((rows) => [`${label}: ${JSON.stringify(value)}`, ...rows].slice(0, 12));
    refresh();
  }

  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : String(err));
  }

  return (
    <>
      <h1>Mock commerce</h1>
      <p className="lede">
        Fires the four frozen event types. Partner never talks to YooKassa. Clock:{' '}
        <span className="mono">{engine.nowIso()}</span>
      </p>
      {error ? <div className="flash error">{error}</div> : null}
      <div className="stack">
        <Card title="Referral capture">
          <div className="row">
            <Field label="Code">
              <input
                className="input"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
            <Field label="Visitor key (not IP)">
              <input
                className="input"
                value={visitorKey}
                onChange={(e) => setVisitorKey(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                try {
                  push('touch', mock.captureRef(code, visitorKey));
                } catch (err) {
                  fail(err);
                }
              }}
            >
              Record touch
            </Button>
          </div>
        </Card>
        <Card title="CustomerRegistered">
          <div className="row">
            <Field label="customerId">
              <input
                className="input"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
              />
            </Field>
            <Field label="commercialAccountId">
              <input
                className="input"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              onClick={() =>
                push(
                  'registered',
                  mock.customerRegistered({
                    eventId: crypto.randomUUID(),
                    customerId,
                    commercialAccountId: accountId,
                    referralCode: code,
                    visitorKey,
                  }),
                )
              }
            >
              Ingest
            </Button>
          </div>
        </Card>
        <Card title="PaymentSucceeded (RUB)">
          <div className="row">
            <Field label="Amount">
              <input
                className="input"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              onClick={() =>
                push(
                  'payment',
                  mock.paymentSucceeded({
                    eventId: crypto.randomUUID(),
                    paymentId: `pay-${customerId}`,
                    orderId: `ord-${customerId}`,
                    customerId,
                    commercialAccountId: accountId,
                    amount: Number(amount),
                  }),
                )
              }
            >
              Ingest payment
            </Button>
          </div>
        </Card>
        <Card title="RefundSucceeded">
          <div className="row">
            <Field label="Amount">
              <input
                className="input"
                value={refund}
                onChange={(e) => setRefund(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                push(
                  'refund',
                  mock.refundSucceeded({
                    eventId: crypto.randomUUID(),
                    refundId: crypto.randomUUID(),
                    paymentId: `pay-${customerId}`,
                    orderId: `ord-${customerId}`,
                    customerId,
                    amount: Number(refund),
                  }),
                )
              }
            >
              Ingest refund
            </Button>
          </div>
        </Card>
        <Card title="Hold clock + close">
          <div className="row">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                engine.advanceDays(30);
                push('clock', engine.nowIso());
              }}
            >
              Advance 30 days
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                push(
                  'closed',
                  mock.commercialAccountClosed({
                    eventId: crypto.randomUUID(),
                    commercialAccountId: accountId,
                  }),
                )
              }
            >
              Close commercial account
            </Button>
          </div>
        </Card>
        <Card title="Event log">
          {log.length === 0 ? (
            <p className="muted">No events yet.</p>
          ) : (
            <ul>
              {log.map((line) => (
                <li key={line} className="mono">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
