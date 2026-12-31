export {
  type SupabaseConfig,
  isSupabaseConfigured,
  resolveBillingProvider,
} from './lib/supabase-config';
export { SupabaseClientService } from './lib/supabase-client.service';
export { SupabaseAuthAdapter } from './lib/supabase-auth.adapter';
export { SupabaseOrgAdapter } from './lib/supabase-org.adapter';
export { SupabaseOnboardingAdapter } from './lib/supabase-onboarding.adapter';
export { SupabaseApiKeysAdapter } from './lib/supabase-api-keys.adapter';
export { SupabaseEmailsAdapter } from './lib/supabase-emails.adapter';
export { SupabaseActivationAdapter } from './lib/supabase-activation.adapter';
export { WebMetricsAdapter } from './lib/web-metrics.adapter';
export { SupabaseProjectAdapter } from './lib/supabase-project.adapter';
export { SupabaseUsageUnitsAdapter } from './lib/supabase-usage-units.adapter';
export { WebBillingAdapter } from './lib/web-billing.adapter';
export { createCore, type Core, type CoreConfig } from './core';
export { workspaces } from './workspaces';
export { billing } from './billing';
export { operations } from './operations';
export { activation, apiKeys, communications } from './tools';
