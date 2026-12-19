import { useCallback, useEffect, useState } from 'react';
import type { PortResult } from '@gorecore/ports';
import { toast } from 'sonner';

import { formatPortError } from '../../lib/format-port-error';

export function useSaveState(isDirty: boolean, isValid: boolean) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isDirty) {
      setSaved(false);
      setError(null);
    }
  }, [isDirty]);

  const canSave = isDirty && isValid && !saving;

  const run = useCallback(async <T,>(task: () => Promise<PortResult<T>>) => {
    setSaving(true);
    setError(null);
    const result = await task();
    setSaving(false);
    if (!result.ok) {
      const message = formatPortError(result.error);
      setError(message);
      toast.error(message);
      return result;
    }
    setSaved(true);
    return result;
  }, []);

  return { saving, saved, error, canSave, run };
}
