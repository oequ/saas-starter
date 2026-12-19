import type { OrganizationId } from './org.model';

export interface LegalDocumentVersions {
  readonly terms: string;
  readonly privacy: string;
}

export interface LegalAcceptanceEvidence extends LegalDocumentVersions {
  readonly subjectId: string;
  readonly acceptedAt: string;
}

export type OnboardingDestination =
  | {
      readonly kind: 'membership';
      readonly organizationId: OrganizationId;
      readonly organizationSlug: string;
    }
  | {
      readonly kind: 'invitation';
      readonly invitationId: string;
      readonly organizationId: OrganizationId;
      readonly organizationSlug: string;
      readonly organizationName: string;
    }
  | {
      readonly kind: 'workspace_required';
    };
