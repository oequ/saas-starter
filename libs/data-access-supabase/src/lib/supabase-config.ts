import type { BillingProviderId } from '@gorecore/ports';

export interface SupabaseConfig {
  readonly onRequestFailure?: import('./request-diagnostics').FailureReporter;
  readonly url: string;
  readonly anonKey: string;
  /**
   * Billing backend: `custom` (ЮKassa) or `mock`.
   * `stripe` is ignored and treated as `custom`.
   */
  readonly billingProvider?: BillingProviderId;
  /**
   * When true, signup shows `/auth/confirm-email` (OTP or link) before onboarding.
   * Requires Supabase Auth `enable_confirmations = true` when using full-stack.
   */
  readonly requireEmailConfirmation?: boolean;
}

export function resolveBillingProvider(
  config: SupabaseConfig,
): BillingProviderId {
  if (config.billingProvider === 'mock') {
    return 'mock';
  }
  return 'custom';
}


export function isSupabaseConfigured(
  config: SupabaseConfig | null | undefined,
): config is SupabaseConfig {
  return Boolean(config?.url?.trim() && config?.anonKey?.trim());
}
