import { useState } from 'react';

import { useAppState } from '../state';
import { Button, Card, Field, rub } from '../ui/primitives';

export function AdminPartnerDetailPage({ partnerId }: { partnerId: string }) {
  const { engine, actor, refresh } = useAppState();
  const [agreement, setAgreement] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  if (actor.kind !== 'admin') {
    return <p className="lede">Admin session required.</p>;
  }

  const partner = engine.listPartners(actor).find((p) => p.id === partnerId);
  if (!partner) {
    return <p className="lede">Unknown partner.</p>;
  }
  const dash = engine.partnerDashboard(actor, partnerId);
  const ledger = engine.listLedger(actor, partnerId);

  function run(label: string, fn: () => void) {
    try {
      fn();
      setError(null);
      setFlash(label);
      refresh();
    } catch (err) {
      setFlash(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <h1>{partner.displayName}</h1>
      <p className="lede">
        Status {partner.status}. Legal {partner.legalType}. INN {partner.inn}.
        Silent attribution rewrite, amount edits, and ledger deletes are not offered.
      </p>
      {error ? <div className="flash error">{error}</div> : null}
      {flash ? <div className="flash">{flash}</div> : null}
      <div className="stack">
        <Card title="Agreement and status">
          <div className="row">
            <Field label="Agreement reference">
              <input
                className="input"
                value={agreement}
                onChange={(e) => setAgreement(e.target.value)}
                placeholder="AGR-…"
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                run('Agreement recorded', () =>
                  engine.addAgreement(actor, partnerId, agreement),
                )
              }
            >
              Record agreement
            </Button>
            <Button
              type="button"
              onClick={() =>
                run('Activated', () => engine.activatePartner(actor, partnerId))
              }
            >
              Activate
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() =>
                run('Suspended', () => engine.suspendPartner(actor, partnerId))
              }
            >
              Suspend
            </Button>
          </div>
        </Card>
        <Card title="Referral">
          {dash.referral ? (
            <>
              <p className="mono">{dash.referral.url}</p>
              <p className="muted">Code {dash.referral.code}</p>
            </>
          ) : (
            <Button
              type="button"
              onClick={() =>
                run('Referral created', () => engine.createReferralLink(actor, partnerId))
              }
            >
              Create referral code
            </Button>
          )}
        </Card>
        <Card title="Projection">
          <p>
            Pending {rub(dash.stats.pending)} · Available {rub(dash.stats.available)} ·
            Paid {rub(dash.stats.paidLifetime)}
          </p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              try {
                const n = engine.releaseEligible(actor);
                setError(null);
                setFlash(`Released ${n} entries`);
                refresh();
              } catch (err) {
                setFlash(null);
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
          >
            Release eligible
          </Button>
        </Card>
        <Card title="Ledger (immutable history)">
          <table>
            <thead>
              <tr>
                <th>Kind</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Event</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((e) => (
                <tr key={e.id}>
                  <td>{e.kind}</td>
                  <td>{rub(e.amount)}</td>
                  <td>{e.status}</td>
                  <td className="mono">{e.eventId.slice(0, 12)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </>
  );
}
