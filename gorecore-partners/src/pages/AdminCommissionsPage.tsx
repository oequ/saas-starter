import { useAppState } from '../state';
import { Card, rub } from '../ui/primitives';

export function AdminCommissionsPage() {
  const { engine, actor } = useAppState();
  if (actor.kind !== 'admin') {
    return <p className="lede">Admin session required.</p>;
  }
  const rows = engine.listCommissions(actor);
  return (
    <>
      <h1>Commissions</h1>
      <p className="lede">
        Inspect only. Amounts are snapshots of gorecore-partner-v1. No edit, no delete.
      </p>
      <Card>
        <table>
          <thead>
            <tr>
              <th>Public id</th>
              <th>Partner</th>
              <th>Rate (bps)</th>
              <th>Qualifying</th>
              <th>Commission</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const partner = engine
                .listPartners(actor)
                .find((p) => p.id === c.partnerId);
              return (
                <tr key={c.id}>
                  <td className="mono">{c.publicId}</td>
                  <td>{partner?.displayName ?? c.partnerId.slice(0, 8)}</td>
                  <td>{c.rateBps}</td>
                  <td>{rub(c.qualifyingAmount)}</td>
                  <td>{rub(c.commissionAmount)}</td>
                  <td>{c.status}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="muted">No commissions.</p> : null}
      </Card>
    </>
  );
}
