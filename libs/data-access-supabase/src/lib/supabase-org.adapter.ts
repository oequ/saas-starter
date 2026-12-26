import { isValidOrganizationSlug, type CreateOrganizationInput, type InviteMemberInput, type UpdateMemberRoleInput, type Organization, type OrganizationId, type OrganizationMember, type OrgPort, type OrgRole, portOk, type PortResult, type UpdateOrganizationInput } from '@gorecore/ports';
import type { AuthSession, OrgContextClaim } from '@gorecore/ports';
import { BehaviorSubject, type Observable } from 'rxjs';

import { SupabaseAuthAdapter } from './supabase-auth.adapter';
import { SupabaseClientService } from './supabase-client.service';
import {
  readActiveOrgSlug,
  writeActiveOrgSlug,
} from './supabase-session.mapper';
import {
  supabaseErr,
  supabaseErrFromPostgrest,
} from './supabase-port-error';
import { supabaseErrFromRpc } from './supabase-rpc-error';

interface DbOrganization {
  id: string;
  slug: string;
  name: string;
  logo_url: string | null;
  created_at: string;
}

const ORG_SELECT_COLUMNS = 'id, slug, name, logo_url, created_at' as const;

const LOGO_DATA_URL_MAX_LENGTH = 2_800_000;

const LOGO_DATA_URL_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/webp;base64,',
] as const;

function validateLogoUrl(
  logoUrl: string | null,
): PortResult<string | null> {
  if (logoUrl === null) {
    return portOk(null);
  }
  if (
    !LOGO_DATA_URL_PREFIXES.some((prefix) => logoUrl.startsWith(prefix)) ||
    logoUrl.length > LOGO_DATA_URL_MAX_LENGTH
  ) {
    return supabaseErr('VALIDATION', 'workspaceLogoInvalid');
  }
  return portOk(logoUrl);
}

interface DbOrganizationMember {
  organization_id: string;
  user_id: string;
  role: string;
  created_at: string;
}

interface DbOrganizationInvitation {
  id: string;
  organization_id: string;
  email: string;
  role: string;
}

interface InviteRpcResult {
  kind: 'member' | 'invitation';
  organization_id: string;
  user_id?: string;
  email: string;
  role: string;
  status: 'active' | 'invited';
}

function mapOrganization(row: DbOrganization): Organization {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    logoUrl: row.logo_url ?? null,
    createdAt: row.created_at,
  };
}

function parseOrgRole(role: string): OrgRole {
  return role === 'owner' || role === 'admin' || role === 'member'
    ? role
    : 'member';
}

function mapMember(
  row: DbOrganizationMember,
  currentUserId: string | null,
  currentEmail: string | null,
): OrganizationMember {
  return {
    organizationId: row.organization_id,
    userId: row.user_id,
    email: row.user_id === currentUserId ? (currentEmail ?? '') : '',
    displayName: null,
    role: parseOrgRole(row.role),
    status: 'active',
  };
}

function mapInvitation(row: DbOrganizationInvitation): OrganizationMember {
  return {
    organizationId: row.organization_id,
    userId: row.id,
    email: row.email,
    displayName: null,
    role: parseOrgRole(row.role),
    status: 'invited',
  };
}

/** Plain OrgPort adapter. */
export class SupabaseOrgAdapter implements OrgPort {
  private readonly organizationsSubject = new BehaviorSubject<
    readonly Organization[]
  >([]);

  private readonly activeOrganizationSubject =
    new BehaviorSubject<Organization | null>(null);

  readonly organizations$: Observable<readonly Organization[]> =
    this.organizationsSubject.asObservable();

  readonly activeOrganization$: Observable<Organization | null> =
    this.activeOrganizationSubject.asObservable();

  private userId: string | null = null;
  private claim: OrgContextClaim | null = null;
  private revision = 0;
  private pending?: Promise<PortResult<readonly Organization[]>>;

  constructor(
    private readonly supabase: SupabaseClientService,
    private readonly authAdapter: SupabaseAuthAdapter,
  ) {}

  syncSession(session: AuthSession | null): void {
    const id = session?.user.id ?? null;
    const claim = session?.claims.org ?? null;
    const changedUser = this.userId !== id;
    if (!changedUser && claim?.organizationId === this.claim?.organizationId &&
        claim?.role === this.claim?.role) return;

    this.invalidateRead();
    this.userId = id;
    this.claim = claim;
    if (changedUser) {
      this.organizationsSubject.next([]);
      this.activeOrganizationSubject.next(null);
      if (id) void this.listOrganizations();
    }
  }

  // Superseded reads must neither publish their result nor clear a newer request.
  invalidateRead(): void {
    this.revision++;
    this.pending = undefined;
  }

  private async currentUserId(): Promise<string | null> {
    const user = await this.authAdapter.getVerifiedUser();
    return user.ok && user.data ? user.data.id : null;
  }

  listOrganizations(): Promise<PortResult<readonly Organization[]>> {
    if (!this.userId) return Promise.resolve(portOk([]));
    if (this.pending) return this.pending;

    const revision = this.revision;
    this.pending = this.readOrganizations(this.userId, revision)
      .catch(() => supabaseErr<readonly Organization[]>('UNAVAILABLE', 'supabaseQueryFailed'))
      .finally(() => {
        if (revision === this.revision) this.pending = undefined;
      });
    return this.pending;
  }

  private async readOrganizations(
    userId: string,
    revision: number,
  ): Promise<PortResult<readonly Organization[]>> {
    const stale = () => revision !== this.revision;
    const superseded = () => supabaseErr<readonly Organization[]>('UNAVAILABLE', 'workspaceChanged');
    const client = this.supabase.getClient();
    if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');

    const user = await this.authAdapter.getVerifiedUser();
    if (stale()) return superseded();
    if (!user.ok) return user;
    if (user.data?.id !== userId) return superseded();

    const { data, error } = await client
      .from('organizations')
      .select(ORG_SELECT_COLUMNS)
      .order('created_at', { ascending: true });
    if (stale()) return superseded();
    if (error) return supabaseErrFromPostgrest(error);

    const organizations = (data ?? []).map(row => mapOrganization(row as DbOrganization));
    const slug = readActiveOrgSlug();
    const active = organizations.find(org => org.slug === slug) ?? organizations[0] ?? null;
    const role = active ? await this.loadMemberRole(active.id, userId) : null;
    if (stale()) return superseded();

    this.organizationsSubject.next(organizations);
    if (stale()) return superseded();
    this.activeOrganizationSubject.next(active);
    if (stale()) return superseded();
    writeActiveOrgSlug(active?.slug ?? null);
    this.authAdapter.setSessionClaims(active && role ? { organizationId: active.id, role } : null);
    return portOk(organizations);
  }

  private async persistSelection(active: Organization | null): Promise<void> {
    this.invalidateRead();
    this.activeOrganizationSubject.next(active);
    writeActiveOrgSlug(active?.slug ?? null);
    await this.authAdapter.persistActiveOrgSlug(active?.slug ?? null);
  }

  private async loadMemberRole(
    organizationId: OrganizationId,
    userId?: string | null,
  ): Promise<OrgRole | null> {
    const client = this.supabase.getClient();
    const uid = userId ?? (await this.currentUserId());
    if (!client || !uid) {
      return null;
    }
    const { data, error } = await client
      .from('organization_members')
      .select('role')
      .eq('organization_id', organizationId)
      .eq('user_id', uid)
      .maybeSingle();
    if (error || !data) {
      return null;
    }
    return parseOrgRole((data as { role: string }).role);
  }

  async getBySlug(slug: string): Promise<PortResult<Organization>> {
    const org = this.organizationsSubject.value.find((o) => o.slug === slug);
    if (!org) {
      return supabaseErr('NOT_FOUND', 'orgNotFoundBySlug', { slug });
    }
    return portOk(org);
  }

  async getMembers(
    organizationId: OrganizationId,
  ): Promise<PortResult<readonly OrganizationMember[]>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const user = await this.authAdapter.getVerifiedUser();
    const currentUserId = user.ok && user.data ? user.data.id : null;
    const currentEmail = user.ok && user.data ? user.data.email : null;

    const [membersResult, invitesResult] = await Promise.all([
      client
        .from('organization_members')
        .select('organization_id, user_id, role, created_at')
        .eq('organization_id', organizationId),
      client
        .from('organization_invitations')
        .select('id, organization_id, email, role')
        .eq('organization_id', organizationId),
    ]);

    if (membersResult.error) {
      return supabaseErrFromPostgrest(membersResult.error);
    }
    if (invitesResult.error) {
      return supabaseErrFromPostgrest(invitesResult.error);
    }

    const members = (membersResult.data ?? []).map((row) =>
      mapMember(row as DbOrganizationMember, currentUserId, currentEmail),
    );
    const invites = (invitesResult.data ?? []).map((row) =>
      mapInvitation(row as DbOrganizationInvitation),
    );

    return portOk([...members, ...invites]);
  }

  async inviteMember(
    organizationId: OrganizationId,
    input: InviteMemberInput,
  ): Promise<PortResult<OrganizationMember>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data, error } = await client.rpc('invite_organization_member', {
      p_organization_id: organizationId,
      p_email: input.email.trim(),
      p_role: input.role,
    });

    if (error) {
      return supabaseErrFromRpc(error);
    }

    this.invalidateRead();
    const payload = data as InviteRpcResult;
    const member: OrganizationMember = {
      organizationId: payload.organization_id,
      userId: payload.user_id ?? crypto.randomUUID(),
      email: payload.email,
      displayName: null,
      role: parseOrgRole(payload.role),
      status: payload.status,
    };

    return portOk(member);
  }

  async removeMember(
    organizationId: OrganizationId,
    userId: string,
  ): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data: target, error: loadError } = await client
      .from('organization_members')
      .select('role')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .maybeSingle();

    if (loadError) {
      return supabaseErrFromPostgrest(loadError);
    }
    if (!target) {
      return supabaseErr('NOT_FOUND', 'memberNotFound');
    }
    if ((target as { role: string }).role === 'owner') {
      return supabaseErr('FORBIDDEN', 'ownerCannotRemove');
    }

    const { error } = await client
      .from('organization_members')
      .delete()
      .eq('organization_id', organizationId)
      .eq('user_id', userId);

    if (error) {
      return supabaseErrFromPostgrest(error);
    }
    this.invalidateRead();
    return portOk(undefined);
  }

  async revokeInvitation(
    organizationId: OrganizationId,
    invitationId: string,
  ): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data, error } = await client
      .from('organization_invitations')
      .delete()
      .eq('id', invitationId)
      .eq('organization_id', organizationId)
      .select('id');

    if (error) {
      return supabaseErrFromPostgrest(error);
    }
    if (!data?.length) {
      return supabaseErr('NOT_FOUND', 'invitationNotFound');
    }
    return portOk(undefined);
  }

  async updateMemberRole(
    organizationId: OrganizationId,
    userId: string,
    input: UpdateMemberRoleInput,
  ): Promise<PortResult<OrganizationMember>> {
    if (input.role !== 'admin' && input.role !== 'member') {
      return supabaseErr('VALIDATION', 'invalidMemberRole');
    }

    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data: existing, error: loadError } = await client
      .from('organization_members')
      .select('organization_id, user_id, role, created_at')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .maybeSingle();

    if (loadError) {
      return supabaseErrFromPostgrest(loadError);
    }
    if (!existing) {
      return supabaseErr('NOT_FOUND', 'memberNotFound');
    }
    if ((existing as DbOrganizationMember).role === 'owner') {
      return supabaseErr('FORBIDDEN', 'ownerRoleCannotChange');
    }

    const { data, error } = await client
      .from('organization_members')
      .update({ role: input.role })
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .select('organization_id, user_id, role, created_at')
      .single();

    if (error) {
      return supabaseErrFromPostgrest(error);
    }

    this.invalidateRead();
    const user = await this.authAdapter.getVerifiedUser();
    const currentUserId = user.ok && user.data ? user.data.id : null;
    const currentEmail = user.ok && user.data ? user.data.email : null;

    return portOk(
      mapMember(data as DbOrganizationMember, currentUserId, currentEmail),
    );
  }

  async update(
    organizationId: OrganizationId,
    input: UpdateOrganizationInput,
  ): Promise<PortResult<Organization>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const patch: { name?: string; logo_url?: string | null } = {};
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (name.length < 2 || name.length > 64) {
        return supabaseErr('VALIDATION', 'workspaceNameInvalid');
      }
      patch.name = name;
    }
    if (input.logoUrl !== undefined) {
      const logoResult = validateLogoUrl(input.logoUrl);
      if (logoResult.ok === false) {
        return { ok: false, error: logoResult.error };
      }
      patch.logo_url = logoResult.data;
    }

    if (Object.keys(patch).length === 0) {
      const existing = this.organizationsSubject.value.find(
        (org) => org.id === organizationId,
      );
      if (!existing) {
        return supabaseErr('NOT_FOUND', 'orgNotFound');
      }
      return portOk(existing);
    }

    const { data, error } = await client
      .from('organizations')
      .update(patch)
      .eq('id', organizationId)
      .select(ORG_SELECT_COLUMNS)
      .single();

    if (error) {
      return supabaseErrFromPostgrest(error);
    }

    this.invalidateRead();
    const organization = mapOrganization(data as DbOrganization);
    const next = this.organizationsSubject.value.map((org) =>
      org.id === organizationId ? organization : org,
    );
    this.organizationsSubject.next(next);
    if (this.activeOrganizationSubject.value?.id === organizationId) {
      this.activeOrganizationSubject.next(organization);
    }

    return portOk(organization);
  }

  async createOrganization(
    input: CreateOrganizationInput,
  ): Promise<PortResult<Organization>> {
    const name = input.name.trim();
    const slug = input.slug.trim().toLowerCase();

    if (name.length < 2 || name.length > 64) {
      return supabaseErr('VALIDATION', 'workspaceNameInvalid');
    }
    if (!isValidOrganizationSlug(slug)) {
      return supabaseErr('VALIDATION', 'workspaceSlugInvalid');
    }

    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data, error } = await client.rpc('create_organization', {
      p_name: name,
      p_slug: slug,
    });

    if (error) {
      return supabaseErrFromRpc(error);
    }

    this.invalidateRead();
    const organization = mapOrganization(data as DbOrganization);
    this.organizationsSubject.next([
      ...this.organizationsSubject.value,
      organization,
    ]);
    await this.selectOrganization(slug);
    return portOk(organization);
  }

  async deleteOrganization(
    organizationId: OrganizationId,
  ): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const role = await this.loadMemberRole(organizationId);
    if (role !== 'owner') {
      return supabaseErr('FORBIDDEN', 'forbidden');
    }

    const { error } = await client
      .from('organizations')
      .delete()
      .eq('id', organizationId);

    if (error) {
      return supabaseErrFromPostgrest(error);
    }

    this.invalidateRead();
    const next = this.organizationsSubject.value.filter(
      (org) => org.id !== organizationId,
    );
    this.organizationsSubject.next(next);
    if (this.activeOrganizationSubject.value?.id === organizationId) {
      await this.persistSelection(next[0] ?? null);
    }

    return portOk(undefined);
  }

  async selectOrganization(slug: string): Promise<PortResult<Organization>> {
    const result = await this.getBySlug(slug);
    if (!result.ok) {
      return result;
    }
    await this.persistSelection(result.data);
    return portOk(result.data);
  }

  async selectPersonal(): Promise<PortResult<void>> {
    await this.persistSelection(null);
    return portOk(undefined);
  }
}
