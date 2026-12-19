import {
  type LegalAcceptanceEvidence,
  type LegalDocumentVersions,
  type OnboardingDestination,
  type OnboardingPort,
  type Organization,
  portOk,
  type PortResult,
} from '@gorecore/ports';

import { MockAuthAdapter } from './mock-auth.adapter';
import { mockErr } from './mock-port-error';
import { MockOrgAdapter } from './mock-org.adapter';

export const MOCK_LEGAL_DOCUMENT_VERSIONS: LegalDocumentVersions = {
  terms: '2026-08-31',
  privacy: '2026-08-31',
};

/** Deterministic demo implementation; invitation management remains out of scope. */
export class MockOnboardingAdapter implements OnboardingPort {
  private readonly evidenceBySubject = new Map<
    string,
    LegalAcceptanceEvidence
  >();

  constructor(
    private readonly auth: MockAuthAdapter,
    private readonly org: MockOrgAdapter,
  ) {}

  async getCurrentLegalDocumentVersions(): Promise<
    PortResult<LegalDocumentVersions>
  > {
    return portOk(MOCK_LEGAL_DOCUMENT_VERSIONS);
  }

  async getLegalAcceptance(): Promise<
    PortResult<LegalAcceptanceEvidence | null>
  > {
    const user = await this.auth.getVerifiedUser();
    if (!user.ok) {
      return user;
    }
    if (!user.data) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }
    return portOk(this.evidenceBySubject.get(user.data.id) ?? null);
  }

  async acceptCurrentLegalDocuments(
    versions: LegalDocumentVersions,
  ): Promise<PortResult<LegalAcceptanceEvidence>> {
    if (
      versions.terms !== MOCK_LEGAL_DOCUMENT_VERSIONS.terms ||
      versions.privacy !== MOCK_LEGAL_DOCUMENT_VERSIONS.privacy
    ) {
      return mockErr('VALIDATION', 'legalDocumentVersionStale');
    }
    const user = await this.auth.getVerifiedUser();
    if (!user.ok) {
      return user;
    }
    if (!user.data) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }
    const evidence: LegalAcceptanceEvidence = {
      ...versions,
      subjectId: user.data.id,
      acceptedAt: new Date().toISOString(),
    };
    this.evidenceBySubject.set(user.data.id, evidence);
    return portOk(evidence);
  }

  async resolveDestination(): Promise<PortResult<OnboardingDestination>> {
    const user = await this.auth.getVerifiedUser();
    if (!user.ok) {
      return user;
    }
    if (!user.data) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }

    // Demo sign-up already collected both legal checkboxes through AuthPort.
    if (!this.evidenceBySubject.has(user.data.id)) {
      this.evidenceBySubject.set(user.data.id, {
        ...MOCK_LEGAL_DOCUMENT_VERSIONS,
        subjectId: user.data.id,
        acceptedAt: new Date().toISOString(),
      });
    }

    const organizations = await this.org.listOrganizations();
    if (!organizations.ok) {
      return organizations;
    }
    const first = organizations.data[0];
    return first
      ? portOk({
          kind: 'membership',
          organizationId: first.id,
          organizationSlug: first.slug,
        })
      : portOk({ kind: 'workspace_required' });
  }

  async claimInvitation(
    _invitationId: string,
  ): Promise<PortResult<Organization>> {
    return mockErr('NOT_FOUND', 'invitationNotFound');
  }
}
