-- Workspace role checks always return a boolean.
create or replace function private.is_org_admin(p_organization_id uuid)
returns boolean language sql stable security definer
set search_path = public
set row_security = off
as $$
  select coalesce(private.user_role_in_org(p_organization_id) in ('owner', 'admin'), false)
$$;

create or replace function private.is_org_owner(p_organization_id uuid)
returns boolean language sql stable security definer
set search_path = public
set row_security = off
as $$
  select coalesce(private.user_role_in_org(p_organization_id) = 'owner', false)
$$;
