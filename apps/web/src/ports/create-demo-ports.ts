import type { AppPorts } from '@gorecore/ports';
export type { AppPorts } from '@gorecore/ports';
import {
  MockActivationAdapter,
  MockApiKeysAdapter,
  MockAuthAdapter,
  MockBillingAdapter,
  MockEmailsAdapter,
  MockMetricsAdapter,
  MockOnboardingAdapter,
  MockOrgAdapter,
} from '@gorecore/adapters-mock';

export function createDemoPorts(): AppPorts {
  const auth = new MockAuthAdapter(null);
  const billing = new MockBillingAdapter();
  const activation = new MockActivationAdapter();
  const apiKeys = new MockApiKeysAdapter();
  const org = new MockOrgAdapter(auth, billing, activation, apiKeys);
  const onboarding = new MockOnboardingAdapter(auth, org);
  const emails = new MockEmailsAdapter(auth, billing, apiKeys);
  const metrics = new MockMetricsAdapter(emails);
  return {
    auth,
    org,
    onboarding,
    billing,
    emails,
    metrics,
    apiKeys,
    activation,
  };
}
