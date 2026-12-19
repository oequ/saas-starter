import type { ActivationPort, ApiKeysPort, EmailsPort, MetricsPort } from '@gorecore/ports';
import type { ModuleContext } from './core';
import { SupabaseActivationAdapter } from './lib/supabase-activation.adapter';
import { SupabaseApiKeysAdapter } from './lib/supabase-api-keys.adapter';
import { SupabaseEmailsAdapter } from './lib/supabase-emails.adapter';
import { WebMetricsAdapter } from './lib/web-metrics.adapter';

export function activation({ supabase }: ModuleContext): ActivationPort {
  return new SupabaseActivationAdapter(supabase);
}

export function apiKeys({ supabase }: ModuleContext): ApiKeysPort {
  return new SupabaseApiKeysAdapter(supabase);
}

export function communications({ supabase }: ModuleContext): {
  emails: EmailsPort;
  metrics: MetricsPort;
} {
  const emails = new SupabaseEmailsAdapter(supabase);
  return { emails, metrics: new WebMetricsAdapter(emails) };
}
