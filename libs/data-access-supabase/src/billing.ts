import { distinctUntilChanged, map } from 'rxjs';
import type { BillingPort } from '@gorecore/ports';
import type { ModuleContext } from './core';
import { WebBillingAdapter } from './lib/web-billing.adapter';

export function billing({ supabase, auth, config, lifetime }: ModuleContext): BillingPort {
  const port = new WebBillingAdapter(null, supabase, { ...config, billingProvider: 'custom' });
  lifetime.add(auth.session$.pipe(
    map(session => session?.pendingFactors ? null : session?.user.id ?? null),
    distinctUntilChanged(),
  ).subscribe(() => port.clearSummary()));
  lifetime.add(() => port.clearSummary());
  return port;
}
