import type { ActivationPort } from './activation.port';
import type { ApiKeysPort } from './api-keys.port';
import type { AuthPort } from './auth.port';
import type { BillingPort } from './billing.port';
import type { EmailsPort } from './emails.port';
import type { MetricsPort } from './metrics.port';
import type { OnboardingPort } from './onboarding.port';
import type { OrgPort } from './org.port';

export type AppPorts = {
  auth: AuthPort;
  org: OrgPort;
  onboarding: OnboardingPort;
  billing: BillingPort;
  emails: EmailsPort;
  metrics: MetricsPort;
  apiKeys: ApiKeysPort;
  activation: ActivationPort;
};
