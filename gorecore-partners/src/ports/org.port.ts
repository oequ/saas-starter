/**
 * Snapshot of Core OrgPort with rxjs streams removed (DG-002). Not used at runtime.
 * Partner isolation uses partner_users the same way Core uses organization_members.
 */
export interface OrganizationSnapshot {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

export interface OrgPort {
  listOrganizations(): Promise<readonly OrganizationSnapshot[]>;
}
