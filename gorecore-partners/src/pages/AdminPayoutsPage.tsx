import { useState } from 'react';

import { useAppState } from '../state';
import { Button, Card, Field, rub } from '../ui/primitives';

export function AdminPayoutsPage() {
  const { engine, actor, partners, refresh } = useAppState();
  const [partnerId, setPartnerId] = useState(partners[0]?.id ?? '');
  const [amount, setAmount] = useState('2000');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (actor.kind !== 'admin') {
    return <p className="lede">Admin session required.</p>;
  }

  const payouts = engine.listPayouts(actor);
  const dash = partnerId ? engine.partnerDashboard(actor, partnerId) : null;

  return (
    <>
      <h1>Payouts</h1>
      <p className="lede">
        Manual record against released ledger entries. Not a bank transfer. Not
        &quot;mark balance paid&quot;.
      </p>
      {error ? <div className="flash error">{error}</div> : null}
      <Card title="Record payout">
        {dash ? (
          <p className="muted">Available {rub(dash.stats.available)}</p>
        ) : null}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            try {
              engine.recordPayout(actor, {
                partnerId,
                amount: Number(amount),
                paidAt: engine.nowIso(),
                reference,
                note,
              });
              setError(null);
              setReference('');
              refresh();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          <Field label="Partner">
            <select
              className="select"
              value={partnerId}
              onChange={(e) => setPartnerId(e.target.value)}
            >
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Amount (RUB integer)">
            <input
              className="input"
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </Field>
          <Field label="Reference">
            <input
              className="input"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              required
            />
          </Field>
          <Field label="Note">
            <textarea
              className="textarea"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <Button type="submit">Record payout</Button>
        </form>
      </Card>
      <Card title="History">
        <table>
          <thead>
            <tr>
              <th>Partner</th>
              <th>Amount</th>
              <th>Reference</th>
              <th>Items</th>
            </tr>
          </thead>
          <tbody>
            {payouts.map((p) => (
              <tr key={p.id}>
                <td>
                  {partners.find((x) => x.id === p.partnerId)?.displayName ??
                    p.partnerId.slice(0, 8)}
                </td>
                <td>{rub(p.amount)}</td>
                <td className="mono">{p.reference}</td>
                <td>{p.itemLedgerIds.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
