import { useState } from 'react';

import { navigate } from '../router';
import { useAppState } from '../state';
import { Button, Card, Field } from '../ui/primitives';
import type { LegalType } from '../ports/partner-port';

export function AdminPartnersPage() {
  const { engine, actor, partners, refresh } = useAppState();
  const [displayName, setDisplayName] = useState('');
  const [legalType, setLegalType] = useState<LegalType>('company');
  const [inn, setInn] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (actor.kind !== 'admin') {
    return <p className="lede">Admin session required.</p>;
  }

  return (
    <>
      <h1>Partners</h1>
      <p className="lede">Admin creates partners. There is no public signup.</p>
      {error ? <div className="flash error">{error}</div> : null}
      <Card title="Create">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              const p = engine.createPartner(actor, { displayName, legalType, inn });
              setDisplayName('');
              setInn('');
              setError(null);
              refresh();
              navigate(`/admin/partners/${p.id}`);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          <Field label="Display name">
            <input
              className="input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </Field>
          <Field label="Legal type">
            <select
              className="select"
              value={legalType}
              onChange={(e) => setLegalType(e.target.value as LegalType)}
            >
              <option value="npd">npd</option>
              <option value="ip">ip</option>
              <option value="company">company</option>
            </select>
          </Field>
          <Field label="INN">
            <input
              className="input"
              value={inn}
              onChange={(e) => setInn(e.target.value)}
              required
            />
          </Field>
          <Button type="submit">Create</Button>
        </form>
      </Card>
      <Card title="Directory">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              <th>Legal</th>
              <th>INN</th>
            </tr>
          </thead>
          <tbody>
            {partners.map((p) => (
              <tr key={p.id}>
                <td>
                  <a
                    href={`/admin/partners/${p.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`/admin/partners/${p.id}`);
                    }}
                  >
                    {p.displayName}
                  </a>
                </td>
                <td>{p.status}</td>
                <td>{p.legalType}</td>
                <td className="mono">{p.inn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
