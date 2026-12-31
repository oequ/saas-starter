import { useCallback, useEffect, useRef, useState } from 'react';
import { type PortResult } from '@gorecore/ports';
import { formatPortError } from './format-port-error';
import { copy } from '../copy';
import { usePorts } from '../PortsContext';

/** Only the last request may update the open account page. */
export function useAccountData<T>(load: () => Promise<PortResult<T>>) {
  const { auth } = usePorts();
  const request = useRef(0);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError('');
    setNeedsSignIn(false);
    try {
      const result = await load();
      if (request.current !== id) return;
      if (result.ok) setData(result.data);
      else {
        setData(undefined);
        setNeedsSignIn(result.error.code === 'UNAUTHENTICATED' || result.error.reason === 'secondFactorRequired');
        setError(formatPortError(result.error));
      }
    } catch {
      if (request.current === id) {
        setData(undefined);
        setError(copy.account.accountUnavailable);
      }
    } finally {
      if (request.current === id) setLoading(false);
    }
  }, [load]);
  useEffect(() => {
    void reload();
    return () => { request.current++; };
  }, [reload]);
  async function retry() {
    if (loading) return;
    if (!needsSignIn) return reload();
    // Clear only the stale local session. AuthGuard preserves the return URL.
    setLoading(true);
    try {
      const result = await auth.signOut('local');
      if (!result.ok) setError(copy.account.localSignOutError);
    } catch {
      setError(copy.account.localSignOutError);
    } finally {
      setLoading(false);
    }
  }

  return { data, error, loading, reload, retry, needsSignIn };
}
