import type { PortResult } from './models/common.model';
import type {
  LegalAcceptanceEvidence,
  LegalDocumentVersions,
  OnboardingDestination,
} from './models/onboarding.model';
import type { Organization } from './models/org.model';

/**
 * Server-authoritative boundary between technical authentication and product access.
 *
 * It deliberately does not own sign-in, invitation management, or workspace CRUD.
 */
export interface OnboardingPort {
  getCurrentLegalDocumentVersions(): Promise<
    PortResult<LegalDocumentVersions>
  >;

  getLegalAcceptance(): Promise<
    PortResult<LegalAcceptanceEvidence | null>
  >;

  acceptCurrentLegalDocuments(
    versions: LegalDocumentVersions,
  ): Promise<PortResult<LegalAcceptanceEvidence>>;

  resolveDestination(): Promise<PortResult<OnboardingDestination>>;

  claimInvitation(invitationId: string): Promise<PortResult<Organization>>;
}
