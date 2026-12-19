import { MockActivationAdapter } from './mock-activation.adapter';
import { MockApiKeysAdapter } from './mock-api-keys.adapter';
import { MockAuthAdapter } from './mock-auth.adapter';
import { MockBillingAdapter } from './mock-billing.adapter';
import {
  MOCK_LEGAL_DOCUMENT_VERSIONS,
  MockOnboardingAdapter,
} from './mock-onboarding.adapter';
import { MockOrgAdapter } from './mock-org.adapter';

function createAdapters() {
  const auth = new MockAuthAdapter(null);
  const billing = new MockBillingAdapter();
  const activation = new MockActivationAdapter();
  const apiKeys = new MockApiKeysAdapter();
  const org = new MockOrgAdapter(auth, billing, activation, apiKeys);
  const onboarding = new MockOnboardingAdapter(auth, org);
  return { auth, onboarding };
}

describe('MockOnboardingAdapter', () => {
  it('requires the current legal document versions', async () => {
    const { auth, onboarding } = createAdapters();
    auth.resetMockState();

    const stale = await onboarding.acceptCurrentLegalDocuments({
      terms: 'stale',
      privacy: MOCK_LEGAL_DOCUMENT_VERSIONS.privacy,
    });

    expect(stale).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION', reason: 'legalDocumentVersionStale' },
    });
  });

  it('resolves an existing membership before workspace creation', async () => {
    const { auth, onboarding } = createAdapters();
    auth.resetMockState();
    await onboarding.acceptCurrentLegalDocuments(
      MOCK_LEGAL_DOCUMENT_VERSIONS,
    );

    const result = await onboarding.resolveDestination();

    expect(result).toMatchObject({
      ok: true,
      data: { kind: 'membership' },
    });
  });

  it('offers a first workspace only when the user has no membership', async () => {
    const { auth, onboarding } = createAdapters();
    const signup = await auth.signUpWithPassword({
      email: 'new@example.com',
      password: 'password-123',
      acceptTerms: true,
      acceptPrivacy: true,
      legalDocumentVersions: MOCK_LEGAL_DOCUMENT_VERSIONS,
    });
    expect(signup.ok).toBe(true);

    const result = await onboarding.resolveDestination();

    expect(result).toEqual({
      ok: true,
      data: { kind: 'workspace_required' },
    });
  });
});
