import { useEffect, useState } from 'react';
import type { LegalDocumentVersions } from '@gorecore/ports';
import { usePorts } from '../PortsContext';

export function useLegalVersions() {
  const { onboarding } = usePorts();
  const [legalVersions, setLegalVersions] =
    useState<LegalDocumentVersions | null>(null);
  const [legalVersionsFailed, setLegalVersionsFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void onboarding.getCurrentLegalDocumentVersions().then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        setLegalVersionsFailed(true);
        return;
      }
      setLegalVersions(result.data);
    });
    return () => {
      active = false;
    };
  }, [onboarding]);

  return { legalVersions, legalVersionsFailed };
}
