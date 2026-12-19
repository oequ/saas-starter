import { distinctUntilChanged, map } from 'rxjs';
import type { OrgPort, OnboardingPort } from '@gorecore/ports';
import type { ModuleContext } from './core';
import { SupabaseOnboardingAdapter } from './lib/supabase-onboarding.adapter';
import { SupabaseOrgAdapter } from './lib/supabase-org.adapter';

export function workspaces({ supabase, auth, lifetime }: ModuleContext): {
  org: OrgPort;
  onboarding: OnboardingPort;
} {
  const org = new SupabaseOrgAdapter(supabase, auth);
  lifetime.add(auth.session$.pipe(
    map(session => session?.user.id ?? null),
    distinctUntilChanged(),
  ).subscribe(() => { void org.listOrganizations(); }));
  return { org, onboarding: new SupabaseOnboardingAdapter(supabase) };
}
