import type { OrgPort, OnboardingPort } from '@gorecore/ports';
import type { ModuleContext } from './core';
import { SupabaseOnboardingAdapter } from './lib/supabase-onboarding.adapter';
import { SupabaseOrgAdapter } from './lib/supabase-org.adapter';

export function workspaces({ supabase, auth, lifetime }: ModuleContext): {
  org: OrgPort;
  onboarding: OnboardingPort;
} {
  const org = new SupabaseOrgAdapter(supabase, auth);
  lifetime.add(auth.session$.subscribe(session => org.syncSession(session?.pendingFactors ? null : session)));
  lifetime.add(() => org.syncSession(null));
  return {
    org,
    onboarding: new SupabaseOnboardingAdapter(supabase, () => org.invalidateRead()),
  };
}
