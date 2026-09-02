import { navigate } from '../router';
import { useAppState } from '../state';
import { Button, Card, rub } from '../ui/primitives';

export function PartnerDashboardPage() {
  const { engine, actor, partners } = useAppState();
  const partnerId =
    actor.kind === 'partner' ? actor.partnerId : partners[0]?.id;
  if (!partnerId) {
    return <p className="lede">No partners yet.</p>;
  }
  if (actor.kind === 'admin') {
    return (
      <>
        <h1>Partner dashboard</h1>
        <p className="lede">
          Switch the session to a partner to see the P-008 view (no customer PII).
        </p>
      </>
    );
  }
  const dash = engine.partnerDashboard(actor, partnerId);
  return (
    <>
      <h1>{dash.displayName}</h1>
      <p className="lede">
        Status {dash.status}. Public commission ids only — no customer contact or
        payment details.
      </p>
      {dash.referral ? (
        <Card title="Referral link">
          <p className="mono">{dash.referral.url}</p>
          <p className="muted">Code {dash.referral.code}</p>
        </Card>
      ) : null}
      <div className="grid">
        <Stat label="Clicks" value={String(dash.stats.clicks)} />
        <Stat label="Registrations" value={String(dash.stats.registrations)} />
        <Stat label="Paid customers" value={String(dash.stats.paidCustomers)} />
        <Stat label="Qualifying sales" value={rub(dash.stats.qualifyingSales)} />
        <Stat label="Pending" value={rub(dash.stats.pending)} />
        <Stat label="Available" value={rub(dash.stats.available)} />
        <Stat label="Paid" value={rub(dash.stats.paidLifetime)} />
      </div>
      <Card title="Commissions">
        <table>
          <thead>
            <tr>
              <th>Id</th>
              <th>Qualifying</th>
              <th>Commission</th>
              <th>Status</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {dash.commissions.map((c) => (
              <tr key={c.publicId}>
                <td className="mono">{c.publicId}</td>
                <td>{rub(c.qualifyingAmount)}</td>
                <td>{rub(c.commissionAmount)}</td>
                <td>{c.status}</td>
                <td>{c.createdAt.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {dash.commissions.length === 0 ? (
          <p className="muted">No commissions yet.</p>
        ) : null}
      </Card>
      <p className="muted" style={{ marginTop: '1rem' }}>
        Copy the referral URL or open{' '}
        <Button
          variant="secondary"
          type="button"
          onClick={() => {
            if (dash.referral) navigate(`/mock/ref/${dash.referral.code}`);
          }}
        >
          Dev capture
        </Button>
      </p>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
