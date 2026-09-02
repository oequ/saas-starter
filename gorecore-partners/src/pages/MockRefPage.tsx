import { useEffect, useState } from 'react';

import { canonicalReferralUrl } from '../domain/codes';
import { useAppState } from '../state';
import { Card } from '../ui/primitives';

export function MockRefPage({ code }: { code: string }) {
  const { mock } = useAppState();
  const [status, setStatus] = useState('Recording touch…');
  const [error, setError] = useState<string | null>(null);
  const url = canonicalReferralUrl(code);

  useEffect(() => {
    let key = sessionStorage.getItem('partnerVisitorKey');
    if (!key) {
      key = crypto.randomUUID();
      sessionStorage.setItem('partnerVisitorKey', key);
    }
    try {
      mock.captureRef(code, key);
      setStatus(`Touch recorded for ${code}.`);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [code, mock]);

  return (
    <>
      <h1>Dev referral capture</h1>
      <p className="lede">
        This route stands in for gorecore.ru. Canonical URL is displayed only —
        this package does not change gorecore.ru.
      </p>
      {error ? <div className="flash error">{error}</div> : <div className="flash">{status}</div>}
      <Card title="Canonical URL">
        <p className="mono">{url}</p>
        <p className="muted">Visitor key is opaque and stored in sessionStorage (not IP).</p>
      </Card>
    </>
  );
}
