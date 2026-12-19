import { useEffect, useState } from 'react';
import type { AuthSession, BillingSummary, Organization } from '@gorecore/ports';

import { usePorts } from '../PortsContext';

export function useAuthSession(): AuthSession | null | undefined {
  const { auth } = usePorts();
  const [session, setSession] = useState<AuthSession | null | undefined>(
    undefined,
  );

  useEffect(() => {
    const sub = auth.session$.subscribe(setSession);
    return () => sub.unsubscribe();
  }, [auth]);

  return session;
}

export function useOrganizations(): {
  organizations: readonly Organization[];
  active: Organization | null;
  loaded: boolean;
} {
  const { org } = usePorts();
  const [organizations, setOrganizations] = useState<readonly Organization[]>(
    [],
  );
  const [active, setActive] = useState<Organization | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const orgsSub = org.organizations$.subscribe(setOrganizations);
    const activeSub = org.activeOrganization$.subscribe(setActive);
    void org.listOrganizations().finally(() => setLoaded(true));
    return () => {
      orgsSub.unsubscribe();
      activeSub.unsubscribe();
    };
  }, [org]);

  return { organizations, active, loaded };
}

export function useBillingSummary(
  organizationId: string | undefined,
): BillingSummary | null {
  const { billing } = usePorts();
  const [summary, setSummary] = useState<BillingSummary | null>(null);

  useEffect(() => {
    const sub = billing.summary$.subscribe(setSummary);
    if (organizationId) {
      void billing.getSummary(organizationId);
    }
    return () => sub.unsubscribe();
  }, [billing, organizationId]);

  return summary;
}
