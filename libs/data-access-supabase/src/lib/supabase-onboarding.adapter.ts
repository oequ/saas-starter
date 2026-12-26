import {
  type LegalAcceptanceEvidence,
  type LegalDocumentVersions,
  type OnboardingDestination,
  type OnboardingPort,
  type Organization,
  portOk,
  type PortResult,
} from '@gorecore/ports';

import { SupabaseClientService } from './supabase-client.service';
import { supabaseErr } from './supabase-port-error';
import { supabaseErrFromRpc } from './supabase-rpc-error';

interface LegalVersionsRpcResult {
  terms: string;
  privacy: string;
}
interface LegalAcceptanceRpcResult extends LegalVersionsRpcResult {
  subject_id: string;
  accepted_at: string;
}

interface DestinationRpcResult {
  kind: OnboardingDestination['kind'];
  organization_id?: string;
  organization_slug?: string;
  organization_name?: string;
  invitation_id?: string;
}

interface ClaimedInvitationRpcResult {
  id: string;
  slug: string;
  name: string;
  logo_url: string | null;
  created_at: string;
}

function mapLegalAcceptance(
  payload: LegalAcceptanceRpcResult,
): LegalAcceptanceEvidence {
  return {
    terms: payload.terms,
    privacy: payload.privacy,
    subjectId: payload.subject_id,
    acceptedAt: payload.accepted_at,
  };
}

/** Supabase implementation of the auth-to-product onboarding boundary. */
export class SupabaseOnboardingAdapter implements OnboardingPort {
  constructor(
    private readonly supabase: SupabaseClientService,
    private readonly membershipChanged?: () => void,
  ) {}

  async getCurrentLegalDocumentVersions(): Promise<
    PortResult<LegalDocumentVersions>
  > {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.rpc(
      'get_current_legal_document_versions',
    );
    if (error) {
      return supabaseErrFromRpc(error);
    }
    const payload = data as LegalVersionsRpcResult;
    return portOk({ terms: payload.terms, privacy: payload.privacy });
  }

  async getLegalAcceptance(): Promise<
    PortResult<LegalAcceptanceEvidence | null>
  > {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.rpc('get_my_legal_acceptance');
    if (error) {
      return supabaseErrFromRpc(error);
    }
    return portOk(
      data ? mapLegalAcceptance(data as LegalAcceptanceRpcResult) : null,
    );
  }

  async acceptCurrentLegalDocuments(
    versions: LegalDocumentVersions,
  ): Promise<PortResult<LegalAcceptanceEvidence>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.rpc('accept_current_legal_documents', {
      p_terms_version: versions.terms,
      p_privacy_version: versions.privacy,
    });
    if (error) {
      return supabaseErrFromRpc(error);
    }
    return portOk(mapLegalAcceptance(data as LegalAcceptanceRpcResult));
  }

  async resolveDestination(): Promise<PortResult<OnboardingDestination>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.rpc('resolve_onboarding_destination');
    if (error) {
      return supabaseErrFromRpc(error);
    }

    const payload = data as DestinationRpcResult;
    if (
      payload.kind === 'membership' &&
      payload.organization_id &&
      payload.organization_slug
    ) {
      return portOk({
        kind: 'membership',
        organizationId: payload.organization_id,
        organizationSlug: payload.organization_slug,
      });
    }
    if (
      payload.kind === 'invitation' &&
      payload.invitation_id &&
      payload.organization_id &&
      payload.organization_slug &&
      payload.organization_name
    ) {
      return portOk({
        kind: 'invitation',
        invitationId: payload.invitation_id,
        organizationId: payload.organization_id,
        organizationSlug: payload.organization_slug,
        organizationName: payload.organization_name,
      });
    }
    if (payload.kind === 'workspace_required') {
      return portOk({ kind: 'workspace_required' });
    }
    return supabaseErr('UNKNOWN', 'onboardingDestinationInvalid');
  }

  async claimInvitation(
    invitationId: string,
  ): Promise<PortResult<Organization>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.rpc('claim_onboarding_invitation', {
      p_invitation_id: invitationId,
    });
    if (error) {
      return supabaseErrFromRpc(error);
    }
    this.membershipChanged?.();
    const payload = data as ClaimedInvitationRpcResult;
    return portOk({
      id: payload.id,
      slug: payload.slug,
      name: payload.name,
      logoUrl: payload.logo_url,
      createdAt: payload.created_at,
    });
  }
}
