-- Gorecore Core schema baseline (no Stripe history).
-- Squashed from the previous 0000–0035 chain. Empty database only: supabase db reset.
-- Billing: organization_billing + apply_billing_subscription (service_role). Provider slug: yookassa.


-- ---------------------------------------------------------------------------
-- 0000_hardened_baseline.sql
-- ---------------------------------------------------------------------------

-- 0000 · Hardened baseline (default-deny on public)
--
-- Why: Supabase grants USAGE on public + broad table access by default.
-- One forgotten "ENABLE ROW LEVEL SECURITY" can expose every row.
-- We revoke first, then grant only what each table needs (see 0001_*).
--
-- Learn: defense-in-depth = privilege layer AND RLS must both allow an action.

revoke all on schema public from anon, authenticated;

revoke all on all tables in schema public from anon, authenticated;

revoke all on all sequences in schema public from anon, authenticated;

revoke all on all functions in schema public from anon, authenticated;

-- Schema access only; table privileges are granted per-table in later migrations.
grant usage on schema public to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 0001_init_orgs.sql
-- ---------------------------------------------------------------------------

-- 0001 · Organizations + members (tenant tables) + RLS (read)
--
-- No permissive INSERT policies: local demo data comes from seed.sql (postgres role).
-- Authenticated users get SELECT only at the privilege layer; writes come in a later step.

create schema if not exists private;

comment on schema private is 'Security definer helpers (added in a later migration).';

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  created_at timestamptz not null default now()
);

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member',
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;

-- Privilege layer: authenticated may only read these tables (RLS still filters rows).
grant select on public.organizations to authenticated;
grant select on public.organization_members to authenticated;

drop policy if exists "orgs_select_member" on public.organizations;
create policy "orgs_select_member"
  on public.organizations
  for select
  to authenticated
  using (
    exists (
      select 1
        from public.organization_members m
       where m.organization_id = organizations.id
         and m.user_id = auth.uid()
    )
  );

drop policy if exists "org_members_select" on public.organization_members;
create policy "org_members_select"
  on public.organization_members
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1
        from public.organization_members m2
       where m2.organization_id = organization_members.organization_id
         and m2.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 0002_org_writes_rls.sql
-- ---------------------------------------------------------------------------

-- 0002 · Org writes, invitations, JWT org claim hook
--
-- Adds security-definer RPCs (no permissive INSERT policies), member/admin RLS,
-- pending invitations, and custom_access_token_hook (active_org_slug in user_metadata).

-- ---------------------------------------------------------------------------
-- private helpers (security definer; not exposed to API)
-- ---------------------------------------------------------------------------

create or replace function private.current_user_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid();
$$;

create or replace function private.user_role_in_org(p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select m.role
    from public.organization_members m
   where m.organization_id = p_organization_id
     and m.user_id = auth.uid()
   limit 1;
$$;

create or replace function private.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.user_role_in_org(p_organization_id) is not null;
$$;

create or replace function private.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.user_role_in_org(p_organization_id) in ('owner', 'admin');
$$;

create or replace function private.is_org_owner(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.user_role_in_org(p_organization_id) = 'owner';
$$;

revoke all on function private.current_user_id() from public, anon, authenticated;
revoke all on function private.user_role_in_org(uuid) from public, anon, authenticated;
revoke all on function private.is_org_member(uuid) from public, anon, authenticated;
revoke all on function private.is_org_admin(uuid) from public, anon, authenticated;
revoke all on function private.is_org_owner(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Pending invitations (email not yet linked to auth.users)
-- ---------------------------------------------------------------------------

create table public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  email text not null,
  role text not null default 'member',
  invited_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint organization_invitations_role_check
    check (role in ('admin', 'member')),
  constraint organization_invitations_email_lower check (email = lower(email)),
  unique (organization_id, email)
);

alter table public.organization_invitations enable row level security;

grant select, insert, delete on public.organization_invitations to authenticated;

drop policy if exists "org_invites_select_member" on public.organization_invitations;
create policy "org_invites_select_member"
  on public.organization_invitations
  for select
  to authenticated
  using (private.is_org_member(organization_id));

drop policy if exists "org_invites_insert_admin" on public.organization_invitations;
create policy "org_invites_insert_admin"
  on public.organization_invitations
  for insert
  to authenticated
  with check (
    private.is_org_admin(organization_id)
    and invited_by = auth.uid()
    and role in ('admin', 'member')
  );

drop policy if exists "org_invites_delete_admin" on public.organization_invitations;
create policy "org_invites_delete_admin"
  on public.organization_invitations
  for delete
  to authenticated
  using (private.is_org_admin(organization_id));

-- ---------------------------------------------------------------------------
-- Table write grants + RLS (organizations: no direct INSERT — use RPC)
-- ---------------------------------------------------------------------------

grant update on public.organizations to authenticated;
grant insert, update, delete on public.organization_members to authenticated;

drop policy if exists "orgs_update_admin" on public.organizations;
create policy "orgs_update_admin"
  on public.organizations
  for update
  to authenticated
  using (private.is_org_admin(id))
  with check (private.is_org_admin(id));

drop policy if exists "org_members_insert_admin" on public.organization_members;
create policy "org_members_insert_admin"
  on public.organization_members
  for insert
  to authenticated
  with check (private.is_org_admin(organization_id));

drop policy if exists "org_members_update_admin" on public.organization_members;
create policy "org_members_update_admin"
  on public.organization_members
  for update
  to authenticated
  using (private.is_org_admin(organization_id))
  with check (
    private.is_org_admin(organization_id)
    and role in ('admin', 'member')
    and not exists (
      select 1
        from public.organization_members existing
       where existing.organization_id = organization_members.organization_id
         and existing.user_id = organization_members.user_id
         and existing.role = 'owner'
    )
  );

drop policy if exists "org_members_delete_admin" on public.organization_members;
create policy "org_members_delete_admin"
  on public.organization_members
  for delete
  to authenticated
  using (
    private.is_org_admin(organization_id)
    and role <> 'owner'
  );

-- ---------------------------------------------------------------------------
-- RPC: create workspace (org + owner membership)
-- ---------------------------------------------------------------------------

create or replace function public.create_organization(p_name text, p_slug text)
returns public.organizations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org public.organizations;
  v_uid uuid := auth.uid();
  v_name text := trim(p_name);
  v_slug text := lower(trim(p_slug));
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 64 then
    raise exception 'workspace name invalid' using errcode = '22023';
  end if;

  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(v_slug) < 2
     or char_length(v_slug) > 48 then
    raise exception 'workspace slug invalid' using errcode = '22023';
  end if;

  insert into public.organizations (name, slug)
  values (v_name, v_slug)
  returning * into v_org;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_org.id, v_uid, 'owner');

  return v_org;
exception
  when unique_violation then
    raise exception 'workspace slug taken' using errcode = '23505';
end;
$$;

revoke all on function public.create_organization(text, text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: invite by email (existing auth user → member row; else invitation)
-- ---------------------------------------------------------------------------

create or replace function public.invite_organization_member(
  p_organization_id uuid,
  p_email text,
  p_role text default 'member'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(trim(p_email));
  v_role text := lower(trim(p_role));
  v_inviter uuid := auth.uid();
  v_user_id uuid;
  v_member public.organization_members;
begin
  if v_inviter is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_email !~ '^[^@]+@[^@]+\.[^@]+$' then
    raise exception 'invalid invite email' using errcode = '22023';
  end if;

  if v_role not in ('admin', 'member') then
    raise exception 'invalid member role' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.organization_invitations i
     where i.organization_id = p_organization_id and i.email = v_email
  ) then
    raise exception 'invite conflict' using errcode = '23505';
  end if;

  select u.id into v_user_id
    from auth.users u
   where lower(u.email) = v_email
   limit 1;

  if v_user_id is not null then
    if exists (
      select 1 from public.organization_members m
       where m.organization_id = p_organization_id and m.user_id = v_user_id
    ) then
      raise exception 'invite conflict' using errcode = '23505';
    end if;

    insert into public.organization_members (organization_id, user_id, role)
    values (p_organization_id, v_user_id, v_role)
    returning * into v_member;

    return jsonb_build_object(
      'kind', 'member',
      'organization_id', v_member.organization_id,
      'user_id', v_member.user_id,
      'role', v_member.role,
      'email', v_email,
      'status', 'active'
    );
  end if;

  insert into public.organization_invitations (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, v_role, v_inviter);

  return jsonb_build_object(
    'kind', 'invitation',
    'organization_id', p_organization_id,
    'email', v_email,
    'role', v_role,
    'status', 'invited'
  );
end;
$$;

revoke all on function public.invite_organization_member(uuid, text, text) from public, anon;
grant execute on function public.invite_organization_member(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Auth hook: embed app_metadata.org from active_org_slug (user_metadata)
-- ---------------------------------------------------------------------------

create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claims jsonb;
  v_user_id uuid;
  v_slug text;
  v_org_id uuid;
  v_role text;
begin
  v_claims := coalesce(event->'claims', '{}'::jsonb);
  v_user_id := nullif(event->>'user_id', '')::uuid;

  if v_user_id is null then
    return jsonb_build_object('claims', v_claims);
  end if;

  v_slug := nullif(trim(both from coalesce(
    v_claims->'user_metadata'->>'active_org_slug',
    ''
  )), '');

  if v_slug is null then
    return jsonb_build_object('claims', v_claims);
  end if;

  select o.id, m.role
    into v_org_id, v_role
    from public.organizations o
    join public.organization_members m
      on m.organization_id = o.id
     and m.user_id = v_user_id
   where o.slug = v_slug
   limit 1;

  if v_org_id is null then
    return jsonb_build_object('claims', v_claims);
  end if;

  v_claims := jsonb_set(
    v_claims,
    '{app_metadata,org}',
    jsonb_build_object(
      'organization_id', v_org_id,
      'role', v_role
    ),
    true
  );

  return jsonb_build_object('claims', v_claims);
end;
$$;

revoke all on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;

grant usage on schema public to supabase_auth_admin;
grant select on table public.organizations to supabase_auth_admin;
grant select on table public.organization_members to supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- 0003_claim_invitations.sql
-- ---------------------------------------------------------------------------

-- 0003 · Claim pending invitations when a user registers (or on demand)

-- ---------------------------------------------------------------------------
-- Claim helper (security definer — reads auth.users by current uid)
-- ---------------------------------------------------------------------------

create or replace function public.claim_my_invitations()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_claimed integer;
begin
  if v_uid is null then
    return 0;
  end if;

  select lower(u.email)
    into v_email
    from auth.users u
   where u.id = v_uid;

  if v_email is null or v_email = '' then
    return 0;
  end if;

  insert into public.organization_members (organization_id, user_id, role)
  select i.organization_id, v_uid, i.role
    from public.organization_invitations i
   where i.email = v_email
  on conflict do nothing;

  get diagnostics v_claimed = row_count;

  delete from public.organization_invitations i
   where i.email = v_email;

  return v_claimed;
end;
$$;

revoke all on function public.claim_my_invitations() from public, anon;
grant execute on function public.claim_my_invitations() to authenticated;

-- ---------------------------------------------------------------------------
-- Trigger: new auth.users row → claim invitations by email
-- ---------------------------------------------------------------------------

create or replace function public.handle_auth_user_claim_invitations()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(new.email);
begin
  if v_email is null or v_email = '' then
    return new;
  end if;

  insert into public.organization_members (organization_id, user_id, role)
  select i.organization_id, new.id, i.role
    from public.organization_invitations i
   where i.email = v_email
  on conflict do nothing;

  delete from public.organization_invitations i
   where i.email = v_email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_claim_invitations on auth.users;
create trigger on_auth_user_claim_invitations
  after insert on auth.users
  for each row
  execute function public.handle_auth_user_claim_invitations();

-- ---------------------------------------------------------------------------
-- Delete organization (owner only)
-- ---------------------------------------------------------------------------

grant delete on public.organizations to authenticated;

drop policy if exists "orgs_delete_owner" on public.organizations;
create policy "orgs_delete_owner"
  on public.organizations
  for delete
  to authenticated
  using (private.is_org_owner(id));

-- ---------------------------------------------------------------------------
-- 0004_create_org_validate_auth_user.sql
-- ---------------------------------------------------------------------------

-- 0004 · Clearer create_organization when JWT uid is missing from auth.users (e.g. after db reset)

create or replace function public.create_organization(p_name text, p_slug text)
returns public.organizations
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_org public.organizations;
  v_uid uuid := auth.uid();
  v_name text := trim(p_name);
  v_slug text := lower(trim(p_slug));
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not exists (select 1 from auth.users u where u.id = v_uid) then
    raise exception 'session stale: sign out and sign in again' using errcode = '28000';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 64 then
    raise exception 'workspace name invalid' using errcode = '22023';
  end if;

  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(v_slug) < 2
     or char_length(v_slug) > 48 then
    raise exception 'workspace slug invalid' using errcode = '22023';
  end if;

  insert into public.organizations (name, slug)
  values (v_name, v_slug)
  returning * into v_org;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_org.id, v_uid, 'owner');

  return v_org;
exception
  when unique_violation then
    raise exception 'workspace slug taken' using errcode = '23505';
end;
$$;

-- ---------------------------------------------------------------------------
-- 0005_fix_rls_recursion.sql
-- ---------------------------------------------------------------------------

-- 0005 · Fix infinite recursion between organizations ↔ organization_members RLS
--
-- orgs_select_member queried organization_members; org_members_select queried
-- organization_members again inside EXISTS → PostgreSQL 42P17.
-- Use security-definer helpers with row_security = off for membership checks.

create or replace function private.user_role_in_org(p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select m.role
    from public.organization_members m
   where m.organization_id = p_organization_id
     and m.user_id = auth.uid()
   limit 1;
$$;

create or replace function private.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select private.user_role_in_org(p_organization_id) is not null;
$$;

create or replace function private.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select private.user_role_in_org(p_organization_id) in ('owner', 'admin');
$$;

create or replace function private.is_org_owner(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select private.user_role_in_org(p_organization_id) = 'owner';
$$;

drop policy if exists "orgs_select_member" on public.organizations;
create policy "orgs_select_member"
  on public.organizations
  for select
  to authenticated
  using (private.is_org_member(id));

drop policy if exists "org_members_select" on public.organization_members;
create policy "org_members_select"
  on public.organization_members
  for select
  to authenticated
  using (private.is_org_member(organization_id));

drop policy if exists "org_members_update_admin" on public.organization_members;
create policy "org_members_update_admin"
  on public.organization_members
  for update
  to authenticated
  using (
    private.is_org_admin(organization_id)
    and role <> 'owner'
  )
  with check (
    private.is_org_admin(organization_id)
    and role in ('admin', 'member')
  );

-- RLS policy expressions run as `authenticated`; EXECUTE required (schema stays private).
grant execute on function private.is_org_member(uuid) to authenticated;
grant execute on function private.is_org_admin(uuid) to authenticated;
grant execute on function private.is_org_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 0006_rls_helper_grants.sql
-- ---------------------------------------------------------------------------

-- 0006 · Allow authenticated role to invoke private helpers used in RLS policies

grant execute on function private.is_org_member(uuid) to authenticated;
grant execute on function private.is_org_admin(uuid) to authenticated;
grant execute on function private.is_org_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 0007_org_seat_limits.sql
-- ---------------------------------------------------------------------------

-- 0007 · Seat limits (active members + pending invitations) per organization

alter table public.organizations
  add column if not exists seats_limit integer not null default 3
  check (seats_limit > 0);

comment on column public.organizations.seats_limit is
  'Max seats (organization_members + organization_invitations) for this workspace.';

-- ---------------------------------------------------------------------------
-- Seat helpers (security definer — bypass RLS for accurate counts)
-- ---------------------------------------------------------------------------

create or replace function private.org_seats_used(p_organization_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select (
    (select count(*)::integer
       from public.organization_members m
      where m.organization_id = p_organization_id)
    +
    (select count(*)::integer
       from public.organization_invitations i
      where i.organization_id = p_organization_id)
  );
$$;

create or replace function private.assert_org_seat_available(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_limit integer;
  v_used integer;
begin
  select o.seats_limit
    into v_limit
    from public.organizations o
   where o.id = p_organization_id;

  if v_limit is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  v_used := private.org_seats_used(p_organization_id);

  if v_used >= v_limit then
    raise exception 'seats exhausted' using errcode = 'P0001';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- BEFORE INSERT triggers (defense in depth for direct INSERT via RLS)
-- ---------------------------------------------------------------------------

create or replace function public.enforce_org_seat_limit()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  perform private.assert_org_seat_available(
    case TG_TABLE_NAME
      when 'organization_members' then new.organization_id
      when 'organization_invitations' then new.organization_id
    end
  );
  return new;
end;
$$;

drop trigger if exists organization_members_seat_limit on public.organization_members;
create trigger organization_members_seat_limit
  before insert on public.organization_members
  for each row
  execute function public.enforce_org_seat_limit();

drop trigger if exists organization_invitations_seat_limit on public.organization_invitations;
create trigger organization_invitations_seat_limit
  before insert on public.organization_invitations
  for each row
  execute function public.enforce_org_seat_limit();

-- ---------------------------------------------------------------------------
-- RPC: invite (with seat check)
-- ---------------------------------------------------------------------------

create or replace function public.invite_organization_member(
  p_organization_id uuid,
  p_email text,
  p_role text default 'member'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(trim(p_email));
  v_role text := lower(trim(p_role));
  v_inviter uuid := auth.uid();
  v_user_id uuid;
  v_member public.organization_members;
begin
  if v_inviter is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_email !~ '^[^@]+@[^@]+\.[^@]+$' then
    raise exception 'invalid invite email' using errcode = '22023';
  end if;

  if v_role not in ('admin', 'member') then
    raise exception 'invalid member role' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.organization_invitations i
     where i.organization_id = p_organization_id and i.email = v_email
  ) then
    raise exception 'invite conflict' using errcode = '23505';
  end if;

  select u.id into v_user_id
    from auth.users u
   where lower(u.email) = v_email
   limit 1;

  if v_user_id is not null then
    if exists (
      select 1 from public.organization_members m
       where m.organization_id = p_organization_id and m.user_id = v_user_id
    ) then
      raise exception 'invite conflict' using errcode = '23505';
    end if;

    perform private.assert_org_seat_available(p_organization_id);

    insert into public.organization_members (organization_id, user_id, role)
    values (p_organization_id, v_user_id, v_role)
    returning * into v_member;

    return jsonb_build_object(
      'kind', 'member',
      'organization_id', v_member.organization_id,
      'user_id', v_member.user_id,
      'role', v_member.role,
      'email', v_email,
      'status', 'active'
    );
  end if;

  perform private.assert_org_seat_available(p_organization_id);

  insert into public.organization_invitations (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, v_role, v_inviter);

  return jsonb_build_object(
    'kind', 'invitation',
    'organization_id', p_organization_id,
    'email', v_email,
    'role', v_role,
    'status', 'invited'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Claim invitations (per-row seat check; skip orgs at capacity)
-- ---------------------------------------------------------------------------

create or replace function public.claim_my_invitations()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_claimed integer := 0;
  v_invite record;
begin
  if v_uid is null then
    return 0;
  end if;

  select lower(u.email)
    into v_email
    from auth.users u
   where u.id = v_uid;

  if v_email is null or v_email = '' then
    return 0;
  end if;

  for v_invite in
    select i.organization_id, i.role, i.invited_by
      from public.organization_invitations i
     where i.email = v_email
  loop
    begin
      delete from public.organization_invitations i
       where i.organization_id = v_invite.organization_id
         and i.email = v_email;

      if exists (
        select 1 from public.organization_members m
         where m.organization_id = v_invite.organization_id
           and m.user_id = v_uid
      ) then
        continue;
      end if;

      perform private.assert_org_seat_available(v_invite.organization_id);

      insert into public.organization_members (organization_id, user_id, role)
      values (v_invite.organization_id, v_uid, v_invite.role);

      v_claimed := v_claimed + 1;
    exception
      when sqlstate 'P0001' then
        insert into public.organization_invitations (organization_id, email, role, invited_by)
        values (v_invite.organization_id, v_email, v_invite.role, v_invite.invited_by)
        on conflict do nothing;
        continue;
    end;
  end loop;

  return v_claimed;
end;
$$;

create or replace function public.handle_auth_user_claim_invitations()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(new.email);
  v_invite record;
begin
  if v_email is null or v_email = '' then
    return new;
  end if;

  for v_invite in
    select i.organization_id, i.role, i.invited_by
      from public.organization_invitations i
     where i.email = v_email
  loop
    begin
      delete from public.organization_invitations i
       where i.organization_id = v_invite.organization_id
         and i.email = v_email;

      if exists (
        select 1 from public.organization_members m
         where m.organization_id = v_invite.organization_id
           and m.user_id = new.id
      ) then
        continue;
      end if;

      perform private.assert_org_seat_available(v_invite.organization_id);

      insert into public.organization_members (organization_id, user_id, role)
      values (v_invite.organization_id, new.id, v_invite.role);
    exception
      when sqlstate 'P0001' then
        insert into public.organization_invitations (organization_id, email, role, invited_by)
        values (v_invite.organization_id, v_email, v_invite.role, v_invite.invited_by)
        on conflict do nothing;
        continue;
    end;
  end loop;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 0008_org_billing_plan.sql
-- ---------------------------------------------------------------------------

-- 0008 · Plan id on organizations + billing snapshot / plan update RPCs

alter table public.organizations
  add column if not exists plan_id text not null default 'free'
  check (plan_id in ('free', 'pro', 'team'));

comment on column public.organizations.plan_id is
  'Commercial plan tier; drives organizations.seats_limit via seat_limit_for_plan.';

-- ---------------------------------------------------------------------------
-- Plan → seat cap (aligned with libs/ports billing.utils DEFAULT_SEAT_LIMIT_BY_PLAN)
-- ---------------------------------------------------------------------------

create or replace function private.seat_limit_for_plan(p_plan_id text)
returns integer
language sql
immutable
as $$
  select case lower(trim(p_plan_id))
    when 'free' then 3
    when 'pro' then 10
    when 'team' then 50
    else 3
  end;
$$;

-- ---------------------------------------------------------------------------
-- Read billing snapshot (members + plan cap from Postgres)
-- ---------------------------------------------------------------------------

create or replace function public.get_organization_billing_snapshot(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_row public.organizations;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_row
    from public.organizations o
   where o.id = p_organization_id;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id)
  );
end;
$$;

revoke all on function public.get_organization_billing_snapshot(uuid) from public, anon;
grant execute on function public.get_organization_billing_snapshot(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Update plan (admin) — sync seats_limit with plan tier
-- ---------------------------------------------------------------------------

create or replace function public.update_organization_plan(
  p_organization_id uuid,
  p_plan_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text := lower(trim(p_plan_id));
  v_row public.organizations;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_plan_id not in ('free', 'pro', 'team') then
    raise exception 'invalid plan id' using errcode = '22023';
  end if;

  update public.organizations o
     set plan_id = v_plan_id,
         seats_limit = private.seat_limit_for_plan(v_plan_id)
   where o.id = p_organization_id
   returning * into v_row;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id)
  );
end;
$$;

revoke all on function public.update_organization_plan(uuid, text) from public, anon;
grant execute on function public.update_organization_plan(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- billing_events (was 0009; Stripe tables omitted)
-- ---------------------------------------------------------------------------

-- Idempotent provider events (ЮKassa webhook/poll). No Stripe tables.
create table public.billing_events (
  provider text not null,
  external_event_id text not null,
  event_type text not null,
  processed_at timestamptz not null default now(),
  primary key (provider, external_event_id)
);

alter table public.billing_events enable row level security;

-- ---------------------------------------------------------------------------
-- 0010_organization_api_keys.sql
-- ---------------------------------------------------------------------------

-- 0010 · Organization API keys (hashed secrets, admin RPCs)

create extension if not exists pgcrypto with schema extensions;

create table public.organization_api_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  token_prefix text not null,
  key_hash text not null,
  permission text not null check (permission in ('full_access', 'sending_access')),
  domain_scope text not null default 'all_domains'
    check (domain_scope = 'all_domains'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index organization_api_keys_org_active_idx
  on public.organization_api_keys (organization_id)
  where revoked_at is null;

alter table public.organization_api_keys enable row level security;

grant select on public.organization_api_keys to authenticated;

drop policy if exists "org_api_keys_select_member" on public.organization_api_keys;
create policy "org_api_keys_select_member"
  on public.organization_api_keys
  for select
  to authenticated
  using (private.is_org_member(organization_id));

create or replace function public.list_organization_api_keys(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', k.id,
          'organization_id', k.organization_id,
          'name', k.name,
          'token_prefix', k.token_prefix,
          'permission', k.permission,
          'domain_scope', k.domain_scope,
          'created_at', k.created_at,
          'last_used_at', k.last_used_at
        )
        order by k.created_at desc
      )
      from public.organization_api_keys k
      where k.organization_id = p_organization_id
        and k.revoked_at is null
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_organization_api_keys(uuid) from public, anon;
grant execute on function public.list_organization_api_keys(uuid) to authenticated;

create or replace function public.create_organization_api_key(
  p_organization_id uuid,
  p_name text,
  p_permission text,
  p_domain_scope text default 'all_domains'
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_name text := trim(p_name);
  v_permission text := trim(p_permission);
  v_domain_scope text := coalesce(nullif(trim(p_domain_scope), ''), 'all_domains');
  v_secret text;
  v_hash text;
  v_prefix text;
  v_row public.organization_api_keys;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if char_length(v_name) < 1 or char_length(v_name) > 128 then
    raise exception 'api key name invalid' using errcode = '22023';
  end if;

  if v_permission not in ('full_access', 'sending_access') then
    raise exception 'api key permission invalid' using errcode = '22023';
  end if;

  if v_domain_scope <> 'all_domains' then
    raise exception 'api key domain scope invalid' using errcode = '22023';
  end if;

  v_secret := 'gc_' || encode(extensions.gen_random_bytes(24), 'hex');
  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  v_prefix := left(v_secret, 12) || '…';

  insert into public.organization_api_keys (
    organization_id,
    name,
    token_prefix,
    key_hash,
    permission,
    domain_scope
  )
  values (
    p_organization_id,
    v_name,
    v_prefix,
    v_hash,
    v_permission,
    v_domain_scope
  )
  returning * into v_row;

  return jsonb_build_object(
    'key', jsonb_build_object(
      'id', v_row.id,
      'organization_id', v_row.organization_id,
      'name', v_row.name,
      'token_prefix', v_row.token_prefix,
      'permission', v_row.permission,
      'domain_scope', v_row.domain_scope,
      'created_at', v_row.created_at,
      'last_used_at', v_row.last_used_at
    ),
    'secret', v_secret
  );
end;
$$;

revoke all on function public.create_organization_api_key(uuid, text, text, text)
  from public, anon;
grant execute on function public.create_organization_api_key(uuid, text, text, text)
  to authenticated;

create or replace function public.revoke_organization_api_key(
  p_organization_id uuid,
  p_key_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_updated integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.organization_api_keys k
     set revoked_at = now()
   where k.id = p_key_id
     and k.organization_id = p_organization_id
     and k.revoked_at is null;

  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    raise exception 'api key not found' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.revoke_organization_api_key(uuid, uuid) from public, anon;
grant execute on function public.revoke_organization_api_key(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 0011_outbound_emails.sql
-- ---------------------------------------------------------------------------

-- 0011 В· Outbound emails + quota enforcement + billing snapshot email usage

-- Align with libs/ports EMAIL_QUOTA_BY_PLAN
create or replace function private.email_quota_for_plan(p_plan_id text)
returns table (monthly_limit integer, daily_limit integer)
language sql
immutable
as $$
  select
    case lower(trim(p_plan_id))
      when 'pro' then 50000
      when 'team' then 100000
      else 3000
    end,
    case lower(trim(p_plan_id))
      when 'pro' then null::integer
      when 'team' then null::integer
      else 100
    end;
$$;

create table public.outbound_emails (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  recipient_email text not null,
  subject text not null,
  status text not null check (
    status in ('delivered', 'bounced', 'queued', 'failed')
  ),
  sent_at timestamptz not null,
  api_key_id uuid references public.organization_api_keys (id) on delete set null,
  created_at timestamptz not null default now()
);

create index outbound_emails_org_sent_at_idx
  on public.outbound_emails (organization_id, sent_at desc);

alter table public.outbound_emails enable row level security;

grant select on public.outbound_emails to authenticated;

drop policy if exists "outbound_emails_select_member" on public.outbound_emails;
create policy "outbound_emails_select_member"
  on public.outbound_emails
  for select
  to authenticated
  using (private.is_org_member(organization_id));

create or replace function private.org_billable_email_count(
  p_organization_id uuid,
  p_since timestamptz default null
)
returns integer
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select count(*)::integer
    from public.outbound_emails e
   where e.organization_id = p_organization_id
     and e.status <> 'queued'
     and (p_since is null or e.sent_at >= p_since);
$$;

create or replace function private.org_billable_emails_today(p_organization_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select private.org_billable_email_count(
    p_organization_id,
    date_trunc('day', now() at time zone 'utc')
  );
$$;

create or replace function public.list_outbound_emails(
  p_organization_id uuid,
  p_query jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_status text := nullif(trim(p_query->>'status'), '');
  v_period text := nullif(trim(p_query->>'period'), '');
  v_search text := lower(nullif(trim(p_query->>'search'), ''));
  v_api_key_id text := nullif(trim(p_query->>'api_key_id'), '');
  v_cutoff timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_period is not null and v_period not in ('15d', '30d', '90d') then
    raise exception 'invalid email list period' using errcode = '22023';
  end if;

  if v_period is not null then
    v_cutoff := now() - (
      case v_period
        when '30d' then interval '30 days'
        when '90d' then interval '90 days'
        else interval '15 days'
      end
    );
  end if;

  return coalesce(
    (
      select jsonb_agg(row_to_json(t) order by t.sent_at desc)
        from (
          select
            e.id,
            e.organization_id,
            e.recipient_email as "to",
            e.subject,
            e.status,
            e.sent_at,
            e.api_key_id,
            k.name as api_key_label
          from public.outbound_emails e
          left join public.organization_api_keys k on k.id = e.api_key_id
          where e.organization_id = p_organization_id
            and (v_status is null or v_status = 'all' or e.status = v_status)
            and (v_cutoff is null or e.sent_at >= v_cutoff)
            and (
              v_search is null
              or lower(e.recipient_email) like '%' || v_search || '%'
              or lower(e.subject) like '%' || v_search || '%'
            )
            and (
              v_api_key_id is null
              or v_api_key_id = 'all'
              or e.api_key_id::text = v_api_key_id
            )
        ) t
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_outbound_emails(uuid, jsonb) from public, anon;
grant execute on function public.list_outbound_emails(uuid, jsonb) to authenticated;

create or replace function public.simulate_outbound_emails(
  p_organization_id uuid,
  p_input jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text;
  v_monthly_limit integer;
  v_daily_limit integer;
  v_month_start timestamptz;
  v_monthly_count integer;
  v_today_count integer;
  v_records jsonb;
  v_record jsonb;
  v_idx integer;
  v_allowed jsonb := '[]'::jsonb;
  v_created jsonb := '[]'::jsonb;
  v_row public.outbound_emails;
  v_default_subject text := coalesce(nullif(trim(p_input->>'subject'), ''), 'Welcome вЂ” your account is ready');
  v_default_to text := coalesce(nullif(trim(p_input->>'to'), ''), 'customer@example.com');
  v_count integer;
  v_api_key_id uuid;
  v_api_key_label text;
  v_status text;
  v_sent_at timestamptz;
  v_subject text;
  v_to text;
  v_capped boolean := false;
  v_requested integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select o.plan_id into v_plan_id
    from public.organizations o
   where o.id = p_organization_id;

  if v_plan_id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  select q.monthly_limit, q.daily_limit
    into v_monthly_limit, v_daily_limit
    from private.email_quota_for_plan(v_plan_id) q;

  v_month_start := date_trunc('month', now() at time zone 'utc');
  v_monthly_count := private.org_billable_email_count(p_organization_id, v_month_start);
  v_today_count := private.org_billable_emails_today(p_organization_id);

  v_records := p_input->'records';
  if v_records is null or jsonb_typeof(v_records) <> 'array' then
    v_count := least(greatest(coalesce((p_input->>'count')::integer, 8), 1), 50);
    v_records := (
      select jsonb_agg(
        jsonb_build_object(
          'sent_at', (now() - (g.i * interval '45 seconds'))::text,
          'status', 'delivered',
          'subject', v_default_subject,
          'to', v_default_to
        )
      )
      from generate_series(0, v_count - 1) as g(i)
    );
  end if;

  v_requested := jsonb_array_length(v_records);

  select k.id, k.name
    into v_api_key_id, v_api_key_label
    from public.organization_api_keys k
   where k.organization_id = p_organization_id
     and k.revoked_at is null
   order by k.created_at asc
   limit 1;

  for v_idx in 0 .. v_requested - 1 loop
    v_record := v_records->v_idx;
    v_status := coalesce(nullif(trim(v_record->>'status'), ''), 'delivered');
    if v_status not in ('delivered', 'bounced', 'queued', 'failed') then
      v_status := 'delivered';
    end if;

    if v_status = 'queued' then
      v_allowed := v_allowed || jsonb_build_array(v_record);
      continue;
    end if;

    if v_monthly_limit is not null and v_monthly_count >= v_monthly_limit then
      v_capped := true;
      exit;
    end if;

    if v_daily_limit is not null and v_today_count >= v_daily_limit then
      v_capped := true;
      exit;
    end if;

    v_allowed := v_allowed || jsonb_build_array(v_record);

    if v_status <> 'queued' then
      v_monthly_count := v_monthly_count + 1;
      v_today_count := v_today_count + 1;
    end if;
  end loop;

  if jsonb_array_length(v_allowed) = 0 then
    if v_monthly_limit is not null
       and private.org_billable_email_count(p_organization_id, v_month_start) >= v_monthly_limit then
      raise exception 'monthly email quota exceeded' using errcode = 'P0001';
    end if;
    if v_daily_limit is not null
       and private.org_billable_emails_today(p_organization_id) >= v_daily_limit then
      raise exception 'daily email quota exceeded' using errcode = 'P0001';
    end if;
    raise exception 'email quota exceeded' using errcode = 'P0001';
  end if;

  for v_idx in 0 .. jsonb_array_length(v_allowed) - 1 loop
    v_record := v_allowed->v_idx;
    v_status := coalesce(nullif(trim(v_record->>'status'), ''), 'delivered');
    v_sent_at := coalesce((v_record->>'sent_at')::timestamptz, now());
    v_subject := coalesce(nullif(trim(v_record->>'subject'), ''), v_default_subject);
    v_to := coalesce(nullif(trim(v_record->>'to'), ''), v_default_to);

    insert into public.outbound_emails (
      organization_id,
      recipient_email,
      subject,
      status,
      sent_at,
      api_key_id
    )
    values (
      p_organization_id,
      v_to,
      v_subject,
      v_status,
      v_sent_at,
      v_api_key_id
    )
    returning * into v_row;

    v_created := v_created || jsonb_build_array(
      jsonb_build_object(
        'id', v_row.id,
        'organizationId', v_row.organization_id,
        'to', v_row.recipient_email,
        'subject', v_row.subject,
        'status', v_row.status,
        'sentAt', v_row.sent_at,
        'apiKeyId', v_row.api_key_id,
        'apiKeyLabel', v_api_key_label
      )
    );
  end loop;

  return jsonb_build_object(
    'created', v_created,
    'totalSent', private.org_billable_email_count(p_organization_id, null),
    'quotaLimit', v_monthly_limit,
    'requestedCount', v_requested,
    'capped', v_capped or jsonb_array_length(v_allowed) < v_requested
  );
end;
$$;

revoke all on function public.simulate_outbound_emails(uuid, jsonb) from public, anon;
grant execute on function public.simulate_outbound_emails(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 0012_organization_activation.sql
-- ---------------------------------------------------------------------------

-- 0012 · Workspace activation status (onboarding gate)

create table public.organization_activation (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  status text not null check (status in ('pending', 'complete')),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.organization_activation enable row level security;

grant select on public.organization_activation to authenticated;

drop policy if exists "org_activation_select_member" on public.organization_activation;
create policy "org_activation_select_member"
  on public.organization_activation
  for select
  to authenticated
  using (private.is_org_member(organization_id));

create or replace function public.create_organization(p_name text, p_slug text)
returns public.organizations
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_org public.organizations;
  v_uid uuid := auth.uid();
  v_name text := trim(p_name);
  v_slug text := lower(trim(p_slug));
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not exists (select 1 from auth.users u where u.id = v_uid) then
    raise exception 'session stale: sign out and sign in again' using errcode = '28000';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 64 then
    raise exception 'workspace name invalid' using errcode = '22023';
  end if;

  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(v_slug) < 2
     or char_length(v_slug) > 48 then
    raise exception 'workspace slug invalid' using errcode = '22023';
  end if;

  insert into public.organizations (name, slug)
  values (v_name, v_slug)
  returning * into v_org;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_org.id, v_uid, 'owner');

  insert into public.organization_activation (organization_id, status)
  values (v_org.id, 'pending')
  on conflict (organization_id) do nothing;

  return v_org;
exception
  when unique_violation then
    raise exception 'workspace slug taken' using errcode = '23505';
end;
$$;

create or replace function public.get_organization_activation_status(p_organization_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_status text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select a.status into v_status
    from public.organization_activation a
   where a.organization_id = p_organization_id;

  return coalesce(v_status, 'pending');
end;
$$;

revoke all on function public.get_organization_activation_status(uuid) from public, anon;
grant execute on function public.get_organization_activation_status(uuid) to authenticated;

create or replace function public.mark_organization_activation_complete(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.organization_activation (
    organization_id,
    status,
    completed_at,
    updated_at
  )
  values (p_organization_id, 'complete', now(), now())
  on conflict (organization_id) do update
    set status = 'complete',
        completed_at = coalesce(organization_activation.completed_at, now()),
        updated_at = now();
end;
$$;

revoke all on function public.mark_organization_activation_complete(uuid) from public, anon;
grant execute on function public.mark_organization_activation_complete(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 0013_billing_multi_provider.sql
-- ---------------------------------------------------------------------------

-- 0013 · organization_billing + apply_billing_subscription (ЮKassa)

create table public.organization_billing (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  provider text not null,
  external_customer_id text not null,
  external_subscription_id text,
  subscription_status text not null default 'none',
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organization_billing_provider_customer_unique
    unique (provider, external_customer_id),
  constraint organization_billing_provider_subscription_unique
    unique (provider, external_subscription_id)
);

create index organization_billing_provider_subscription_idx
  on public.organization_billing (provider, external_subscription_id)
  where external_subscription_id is not null;

alter table public.organization_billing enable row level security;

grant select on public.organization_billing to authenticated;

drop policy if exists "org_billing_select_member" on public.organization_billing;
create policy "org_billing_select_member"
  on public.organization_billing
  for select
  to authenticated
  using (private.is_org_member(organization_id));

create or replace function public.apply_billing_subscription(
  p_organization_id uuid,
  p_plan_id text,
  p_provider text,
  p_external_customer_id text,
  p_external_subscription_id text,
  p_subscription_status text,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text := lower(trim(p_plan_id));
  v_provider text := lower(trim(p_provider));
  v_row public.organizations;
begin
  if v_plan_id not in ('free', 'pro', 'team') then
    raise exception 'invalid plan id' using errcode = '22023';
  end if;

  if v_provider = '' then
    raise exception 'billing provider required' using errcode = '22023';
  end if;

  update public.organizations o
     set plan_id = v_plan_id,
         seats_limit = private.seat_limit_for_plan(v_plan_id)
   where o.id = p_organization_id
   returning * into v_row;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  insert into public.organization_billing (
    organization_id,
    provider,
    external_customer_id,
    external_subscription_id,
    subscription_status,
    current_period_end,
    cancel_at_period_end,
    updated_at
  )
  values (
    p_organization_id,
    v_provider,
    p_external_customer_id,
    p_external_subscription_id,
    coalesce(nullif(trim(p_subscription_status), ''), 'none'),
    p_current_period_end,
    coalesce(p_cancel_at_period_end, false),
    now()
  )
  on conflict (organization_id) do update
    set provider = excluded.provider,
        external_customer_id = excluded.external_customer_id,
        external_subscription_id = coalesce(
          excluded.external_subscription_id,
          organization_billing.external_subscription_id
        ),
        subscription_status = excluded.subscription_status,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        updated_at = now();

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id),
    'subscription_status', coalesce(nullif(trim(p_subscription_status), ''), 'none'),
    'billing_provider', v_provider
  );
end;
$$;

create or replace function public.link_organization_billing_provider(
  p_organization_id uuid,
  p_provider text,
  p_external_customer_id text,
  p_external_subscription_id text default null,
  p_subscription_status text default 'active'
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_provider text := lower(trim(p_provider));
begin
  if v_provider = '' then
    raise exception 'billing provider required' using errcode = '22023';
  end if;

  insert into public.organization_billing (
    organization_id,
    provider,
    external_customer_id,
    external_subscription_id,
    subscription_status
  )
  values (
    p_organization_id,
    v_provider,
    p_external_customer_id,
    p_external_subscription_id,
    coalesce(nullif(trim(p_subscription_status), ''), 'active')
  )
  on conflict (organization_id) do update
    set provider = excluded.provider,
        external_customer_id = excluded.external_customer_id,
        external_subscription_id = coalesce(
          excluded.external_subscription_id,
          organization_billing.external_subscription_id
        ),
        subscription_status = excluded.subscription_status,
        updated_at = now();
end;
$$;

create or replace function public.get_organization_billing_snapshot(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_row public.organizations;
  v_billing public.organization_billing;
  v_plan_id text;
  v_month_start timestamptz;
  v_emails_month integer;
  v_emails_today integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_row
    from public.organizations o
   where o.id = p_organization_id;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  select * into v_billing
    from public.organization_billing b
   where b.organization_id = p_organization_id;

  v_plan_id := v_row.plan_id;
  v_month_start := date_trunc('month', now() at time zone 'utc');
  v_emails_month := private.org_billable_email_count(p_organization_id, v_month_start);
  v_emails_today := private.org_billable_emails_today(p_organization_id);

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id),
    'subscription_status', coalesce(v_billing.subscription_status, 'none'),
    'current_period_end', v_billing.current_period_end,
    'cancel_at_period_end', coalesce(v_billing.cancel_at_period_end, false),
    'billing_provider', coalesce(v_billing.provider, 'none'),
    'has_billing_customer', v_billing.external_customer_id is not null,
    'emails_used_month', v_emails_month,
    'emails_used_today', v_emails_today,
    'emails_monthly_limit', (select monthly_limit from private.email_quota_for_plan(v_plan_id)),
    'emails_daily_limit', (select daily_limit from private.email_quota_for_plan(v_plan_id))
  );
end;
$$;

revoke all on function public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean
) from public, anon, authenticated;

revoke all on function public.link_organization_billing_provider(uuid, text, text, text, text)
  from public, anon, authenticated;

grant execute on function public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean
) to service_role;

grant execute on function public.link_organization_billing_provider(uuid, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 0014_organization_invoices.sql
-- ---------------------------------------------------------------------------

-- 0014 · Invoice mirror (ЮKassa / custom provider)

create table public.organization_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  external_invoice_id text not null,
  invoice_number text not null default '',
  amount_due bigint not null default 0,
  amount_paid bigint not null default 0,
  currency text not null default 'usd',
  status text not null,
  invoice_created_at timestamptz not null,
  hosted_url text not null default '',
  invoice_pdf text not null default '',
  created_at timestamptz not null default now(),
  constraint organization_invoices_provider_external_unique
    unique (provider, external_invoice_id)
);

create index organization_invoices_org_created_idx
  on public.organization_invoices (organization_id, invoice_created_at desc);

alter table public.organization_invoices enable row level security;

grant select on public.organization_invoices to authenticated;

drop policy if exists "org_invoices_select_member" on public.organization_invoices;
create policy "org_invoices_select_member"
  on public.organization_invoices
  for select
  to authenticated
  using (private.is_org_member(organization_id));

create or replace function public.upsert_organization_invoice(
  p_organization_id uuid,
  p_provider text,
  p_external_invoice_id text,
  p_invoice_number text,
  p_amount_due bigint,
  p_amount_paid bigint,
  p_currency text,
  p_status text,
  p_invoice_created_at timestamptz,
  p_hosted_url text default '',
  p_invoice_pdf text default ''
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_provider text := lower(trim(p_provider));
  v_status text := lower(trim(p_status));
begin
  if v_provider = '' or trim(p_external_invoice_id) = '' then
    raise exception 'provider and external_invoice_id required' using errcode = '22023';
  end if;

  if v_status not in ('draft', 'open', 'paid', 'uncollectible', 'void') then
    raise exception 'invalid invoice status' using errcode = '22023';
  end if;

  insert into public.organization_invoices (
    organization_id,
    provider,
    external_invoice_id,
    invoice_number,
    amount_due,
    amount_paid,
    currency,
    status,
    invoice_created_at,
    hosted_url,
    invoice_pdf
  )
  values (
    p_organization_id,
    v_provider,
    trim(p_external_invoice_id),
    coalesce(trim(p_invoice_number), ''),
    coalesce(p_amount_due, 0),
    coalesce(p_amount_paid, 0),
    lower(coalesce(trim(p_currency), 'usd')),
    v_status,
    p_invoice_created_at,
    coalesce(trim(p_hosted_url), ''),
    coalesce(trim(p_invoice_pdf), '')
  )
  on conflict (provider, external_invoice_id) do update
    set organization_id = excluded.organization_id,
        invoice_number = excluded.invoice_number,
        amount_due = excluded.amount_due,
        amount_paid = excluded.amount_paid,
        currency = excluded.currency,
        status = excluded.status,
        invoice_created_at = excluded.invoice_created_at,
        hosted_url = excluded.hosted_url,
        invoice_pdf = excluded.invoice_pdf;
end;
$$;

create or replace function public.list_organization_invoices(
  p_organization_id uuid,
  p_limit integer default 24,
  p_cursor text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 24), 100));
  v_cursor_created timestamptz;
  v_cursor_id uuid;
  v_rows public.organization_invoices[];
  v_items jsonb := '[]'::jsonb;
  v_row public.organization_invoices;
  v_next_cursor text := null;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_cursor is not null and trim(p_cursor) <> '' then
    select i.invoice_created_at, i.id
      into v_cursor_created, v_cursor_id
      from public.organization_invoices i
     where i.organization_id = p_organization_id
       and i.id = trim(p_cursor)::uuid
     limit 1;
  end if;

  select array_agg(i order by i.invoice_created_at desc, i.id desc)
    into v_rows
    from (
      select *
        from public.organization_invoices i
       where i.organization_id = p_organization_id
         and (
           v_cursor_id is null
           or (i.invoice_created_at, i.id) < (v_cursor_created, v_cursor_id)
         )
       order by i.invoice_created_at desc, i.id desc
       limit v_limit + 1
    ) i;

  if v_rows is null then
    return jsonb_build_object('items', '[]'::jsonb, 'nextCursor', null);
  end if;

  if array_length(v_rows, 1) > v_limit then
    v_rows := v_rows[1:v_limit];
    v_next_cursor := v_rows[array_length(v_rows, 1)].id::text;
  end if;

  foreach v_row in array v_rows loop
    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'id', v_row.id::text,
        'number', v_row.invoice_number,
        'amountDue', v_row.amount_due,
        'amountPaid', v_row.amount_paid,
        'currency', v_row.currency,
        'status', v_row.status,
        'created', v_row.invoice_created_at,
        'hostedInvoiceUrl', v_row.hosted_url,
        'invoicePdf', v_row.invoice_pdf
      )
    );
  end loop;

  return jsonb_build_object(
    'items', v_items,
    'nextCursor', v_next_cursor
  );
end;
$$;

revoke all on function public.upsert_organization_invoice(
  uuid, text, text, text, bigint, bigint, text, text, timestamptz, text, text
) from public, anon, authenticated;

revoke all on function public.list_organization_invoices(uuid, integer, text)
  from public, anon, authenticated;

grant execute on function public.upsert_organization_invoice(
  uuid, text, text, text, bigint, bigint, text, text, timestamptz, text, text
) to service_role;

grant execute on function public.list_organization_invoices(uuid, integer, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- apply_billing_subscription seats_limit (was 0015; Stripe wrapper omitted)
-- ---------------------------------------------------------------------------

-- 0015 · Team per-seat: optional seats_limit on apply_billing_subscription

drop function if exists public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean
);

create or replace function public.apply_billing_subscription(
  p_organization_id uuid,
  p_plan_id text,
  p_provider text,
  p_external_customer_id text,
  p_external_subscription_id text,
  p_subscription_status text,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_seats_limit integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text := lower(trim(p_plan_id));
  v_provider text := lower(trim(p_provider));
  v_row public.organizations;
  v_seats_limit integer;
begin
  if v_plan_id not in ('free', 'pro', 'team') then
    raise exception 'invalid plan id' using errcode = '22023';
  end if;

  if v_provider = '' then
    raise exception 'billing provider required' using errcode = '22023';
  end if;

  if p_seats_limit is not null then
    v_seats_limit := greatest(1, least(p_seats_limit, 50));
  else
    v_seats_limit := private.seat_limit_for_plan(v_plan_id);
  end if;

  update public.organizations o
     set plan_id = v_plan_id,
         seats_limit = v_seats_limit
   where o.id = p_organization_id
   returning * into v_row;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  insert into public.organization_billing (
    organization_id,
    provider,
    external_customer_id,
    external_subscription_id,
    subscription_status,
    current_period_end,
    cancel_at_period_end,
    updated_at
  )
  values (
    p_organization_id,
    v_provider,
    nullif(trim(p_external_customer_id), ''),
    nullif(trim(p_external_subscription_id), ''),
    coalesce(nullif(trim(p_subscription_status), ''), 'none'),
    p_current_period_end,
    coalesce(p_cancel_at_period_end, false),
    now()
  )
  on conflict (organization_id) do update
    set provider = excluded.provider,
        external_customer_id = excluded.external_customer_id,
        external_subscription_id = coalesce(
          excluded.external_subscription_id,
          organization_billing.external_subscription_id
        ),
        subscription_status = excluded.subscription_status,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        updated_at = now();

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id),
    'subscription_status', coalesce(nullif(trim(p_subscription_status), ''), 'none'),
    'billing_provider', v_provider
  );
end;
$$;

revoke all on function public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean, integer
) from public, anon, authenticated;

grant execute on function public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean, integer
) to service_role;

-- ---------------------------------------------------------------------------
-- 0016_organization_logo_url.sql
-- ---------------------------------------------------------------------------

-- 0016 · Workspace logo (data URL stored on organizations)

alter table public.organizations
  add column if not exists logo_url text;

comment on column public.organizations.logo_url is
  'Workspace icon: data URL (data:image/...) or null. Set via authenticated UPDATE (admin/owner).';

-- ---------------------------------------------------------------------------
-- 0017_update_organization_plan_seats.sql
-- ---------------------------------------------------------------------------

-- 0017 · Optional seats_limit on update_organization_plan (Team per-seat mock / checkout)

drop function if exists public.update_organization_plan(uuid, text);

create or replace function public.update_organization_plan(
  p_organization_id uuid,
  p_plan_id text,
  p_seats_limit integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text := lower(trim(p_plan_id));
  v_row public.organizations;
  v_seats_limit integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_plan_id not in ('free', 'pro', 'team') then
    raise exception 'invalid plan id' using errcode = '22023';
  end if;

  if p_seats_limit is not null then
    v_seats_limit := greatest(1, least(p_seats_limit, 50));
  else
    v_seats_limit := private.seat_limit_for_plan(v_plan_id);
  end if;

  update public.organizations o
     set plan_id = v_plan_id,
         seats_limit = v_seats_limit
   where o.id = p_organization_id
   returning * into v_row;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id)
  );
end;
$$;

revoke all on function public.update_organization_plan(uuid, text, integer) from public, anon;
grant execute on function public.update_organization_plan(uuid, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 0018_block_invite_when_payment_past_due.sql
-- ---------------------------------------------------------------------------

-- Block invites when billing is past_due or unpaid.

create or replace function public.invite_organization_member(
  p_organization_id uuid,
  p_email text,
  p_role text default 'member'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(trim(p_email));
  v_role text := lower(trim(p_role));
  v_inviter uuid := auth.uid();
  v_user_id uuid;
  v_member public.organization_members;
begin
  if v_inviter is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.organization_billing b
     where b.organization_id = p_organization_id
       and b.subscription_status in ('past_due', 'unpaid')
  ) then
    raise exception 'billing payment past due' using errcode = 'P0001';
  end if;

  if v_email !~ '^[^@]+@[^@]+\.[^@]+$' then
    raise exception 'invalid invite email' using errcode = '22023';
  end if;

  if v_role not in ('admin', 'member') then
    raise exception 'invalid member role' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.organization_invitations i
     where i.organization_id = p_organization_id and i.email = v_email
  ) then
    raise exception 'invite conflict' using errcode = '23505';
  end if;

  select u.id into v_user_id
    from auth.users u
   where lower(u.email) = v_email
   limit 1;

  if v_user_id is not null then
    if exists (
      select 1 from public.organization_members m
       where m.organization_id = p_organization_id and m.user_id = v_user_id
    ) then
      raise exception 'invite conflict' using errcode = '23505';
    end if;

    perform private.assert_org_seat_available(p_organization_id);

    insert into public.organization_members (organization_id, user_id, role)
    values (p_organization_id, v_user_id, v_role)
    returning * into v_member;

    return jsonb_build_object(
      'kind', 'member',
      'organization_id', v_member.organization_id,
      'user_id', v_member.user_id,
      'role', v_member.role,
      'email', v_email,
      'status', 'active'
    );
  end if;

  perform private.assert_org_seat_available(p_organization_id);

  insert into public.organization_invitations (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, v_role, v_inviter);

  return jsonb_build_object(
    'kind', 'invitation',
    'organization_id', p_organization_id,
    'email', v_email,
    'role', v_role,
    'status', 'invited'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 0019_guard_seats_limit_override.sql
-- ---------------------------------------------------------------------------

-- 0019 · Only allow seats_limit override for team plan (E1 security fix)
--
-- Previously update_organization_plan and apply_billing_subscription accepted
-- any p_seats_limit value for any plan.  An org admin on the free plan could
-- call update_organization_plan('org_id', 'free', 50) to bypass the 3-seat cap.
-- Now: p_seats_limit is only honoured when the plan is 'team'; otherwise the
-- canonical seat_limit_for_plan value is used.

-- 1. update_organization_plan (callable by authenticated org admins)

drop function if exists public.update_organization_plan(uuid, text, integer);

create or replace function public.update_organization_plan(
  p_organization_id uuid,
  p_plan_id text,
  p_seats_limit integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text := lower(trim(p_plan_id));
  v_row public.organizations;
  v_seats_limit integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_plan_id not in ('free', 'pro', 'team') then
    raise exception 'invalid plan id' using errcode = '22023';
  end if;

  if v_plan_id = 'team' and p_seats_limit is not null then
    v_seats_limit := greatest(1, least(p_seats_limit, 50));
  else
    v_seats_limit := private.seat_limit_for_plan(v_plan_id);
  end if;

  update public.organizations o
     set plan_id = v_plan_id,
         seats_limit = v_seats_limit
   where o.id = p_organization_id
   returning * into v_row;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id)
  );
end;
$$;

revoke all on function public.update_organization_plan(uuid, text, integer) from public, anon;
grant execute on function public.update_organization_plan(uuid, text, integer) to authenticated;

-- 2. apply_billing_subscription (service_role only — defense in depth)

drop function if exists public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean, integer
);

create or replace function public.apply_billing_subscription(
  p_organization_id uuid,
  p_plan_id text,
  p_provider text,
  p_external_customer_id text,
  p_external_subscription_id text,
  p_subscription_status text,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_seats_limit integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text := lower(trim(p_plan_id));
  v_provider text := lower(trim(p_provider));
  v_row public.organizations;
  v_seats_limit integer;
begin
  if v_plan_id not in ('free', 'pro', 'team') then
    raise exception 'invalid plan id' using errcode = '22023';
  end if;

  if v_provider = '' then
    raise exception 'billing provider required' using errcode = '22023';
  end if;

  if v_plan_id = 'team' and p_seats_limit is not null then
    v_seats_limit := greatest(1, least(p_seats_limit, 50));
  else
    v_seats_limit := private.seat_limit_for_plan(v_plan_id);
  end if;

  update public.organizations o
     set plan_id = v_plan_id,
         seats_limit = v_seats_limit
   where o.id = p_organization_id
   returning * into v_row;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  insert into public.organization_billing (
    organization_id,
    provider,
    external_customer_id,
    external_subscription_id,
    subscription_status,
    current_period_end,
    cancel_at_period_end,
    updated_at
  )
  values (
    p_organization_id,
    v_provider,
    nullif(trim(p_external_customer_id), ''),
    nullif(trim(p_external_subscription_id), ''),
    coalesce(nullif(trim(p_subscription_status), ''), 'none'),
    p_current_period_end,
    coalesce(p_cancel_at_period_end, false),
    now()
  )
  on conflict (organization_id) do update
    set provider = excluded.provider,
        external_customer_id = excluded.external_customer_id,
        external_subscription_id = coalesce(
          excluded.external_subscription_id,
          organization_billing.external_subscription_id
        ),
        subscription_status = excluded.subscription_status,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        updated_at = now();

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id),
    'subscription_status', coalesce(nullif(trim(p_subscription_status), ''), 'none'),
    'billing_provider', v_provider
  );
end;
$$;

revoke all on function public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean, integer
) from public, anon, authenticated;

grant execute on function public.apply_billing_subscription(
  uuid, text, text, text, text, text, timestamptz, boolean, integer
) to service_role;

-- ---------------------------------------------------------------------------
-- 0020_revoke_direct_select_api_keys.sql
-- ---------------------------------------------------------------------------

-- 0020 · Revoke direct SELECT on organization_api_keys (D4 security fix)
--
-- The table has a key_hash column.  Direct SELECT via PostgREST would
-- expose it to any org member.  All application access goes through
-- list_organization_api_keys RPC (security definer, row_security = off)
-- which never returns key_hash.  Revoke the direct grant.

revoke select on public.organization_api_keys from authenticated;

drop policy if exists "org_api_keys_select_member" on public.organization_api_keys;

-- ---------------------------------------------------------------------------
-- 0021_block_member_insert_past_due.sql
-- ---------------------------------------------------------------------------

-- 0021 · BEFORE INSERT trigger: block new members/invitations when past_due (M1)
--
-- The invite_organization_member RPC already checks billing status, but
-- direct INSERTs through RLS bypass that check.  This trigger enforces
-- the constraint at the database level for any insert path.

create or replace function private.block_insert_if_payment_past_due()
returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1
      from public.organization_billing b
     where b.organization_id = NEW.organization_id
       and b.subscription_status in ('past_due', 'unpaid')
  ) then
    raise exception 'cannot add members while billing is past due'
      using errcode = 'P0001';
  end if;

  return NEW;
end;
$$;

drop trigger if exists trg_block_member_insert_past_due on public.organization_members;
create trigger trg_block_member_insert_past_due
  before insert on public.organization_members
  for each row
  execute function private.block_insert_if_payment_past_due();

drop trigger if exists trg_block_invitation_insert_past_due on public.organization_invitations;
create trigger trg_block_invitation_insert_past_due
  before insert on public.organization_invitations
  for each row
  execute function private.block_insert_if_payment_past_due();

-- ---------------------------------------------------------------------------
-- 0022_count_queued_emails_in_quota.sql
-- ---------------------------------------------------------------------------

-- 0022 В· Count queued emails in billing quota (M2 security fix)
--
-- org_billable_email_count excluded status='queued', and
-- simulate_outbound_emails skipped quota checks for queued records.
-- A user could insert unlimited queued records bypassing the quota.
-- Fix: include queued in the count and remove the bypass branch.

-- 1. Count all non-failed statuses (delivered, bounced, queued)
create or replace function private.org_billable_email_count(
  p_organization_id uuid,
  p_since timestamptz default null
)
returns integer
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select count(*)::integer
    from public.outbound_emails e
   where e.organization_id = p_organization_id
     and e.status <> 'failed'
     and (p_since is null or e.sent_at >= p_since);
$$;

-- 2. Recreate simulate_outbound_emails without the queued bypass
create or replace function public.simulate_outbound_emails(
  p_organization_id uuid,
  p_input jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text;
  v_monthly_limit integer;
  v_daily_limit integer;
  v_month_start timestamptz;
  v_monthly_count integer;
  v_today_count integer;
  v_records jsonb;
  v_record jsonb;
  v_idx integer;
  v_allowed jsonb := '[]'::jsonb;
  v_created jsonb := '[]'::jsonb;
  v_row public.outbound_emails;
  v_default_subject text := coalesce(nullif(trim(p_input->>'subject'), ''), 'Welcome вЂ” your account is ready');
  v_default_to text := coalesce(nullif(trim(p_input->>'to'), ''), 'customer@example.com');
  v_count integer;
  v_api_key_id uuid;
  v_api_key_label text;
  v_status text;
  v_sent_at timestamptz;
  v_subject text;
  v_to text;
  v_capped boolean := false;
  v_requested integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select o.plan_id into v_plan_id
    from public.organizations o
   where o.id = p_organization_id;

  if v_plan_id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  select q.monthly_limit, q.daily_limit
    into v_monthly_limit, v_daily_limit
    from private.email_quota_for_plan(v_plan_id) q;

  v_month_start := date_trunc('month', now() at time zone 'utc');
  v_monthly_count := private.org_billable_email_count(p_organization_id, v_month_start);
  v_today_count := private.org_billable_emails_today(p_organization_id);

  v_records := p_input->'records';
  if v_records is null or jsonb_typeof(v_records) <> 'array' then
    v_count := least(greatest(coalesce((p_input->>'count')::integer, 8), 1), 50);
    v_records := (
      select jsonb_agg(
        jsonb_build_object(
          'sent_at', (now() - (g.i * interval '45 seconds'))::text,
          'status', 'delivered',
          'subject', v_default_subject,
          'to', v_default_to
        )
      )
      from generate_series(0, v_count - 1) as g(i)
    );
  end if;

  v_requested := jsonb_array_length(v_records);

  select k.id, k.name
    into v_api_key_id, v_api_key_label
    from public.organization_api_keys k
   where k.organization_id = p_organization_id
     and k.revoked_at is null
   order by k.created_at asc
   limit 1;

  for v_idx in 0 .. v_requested - 1 loop
    v_record := v_records->v_idx;
    v_status := coalesce(nullif(trim(v_record->>'status'), ''), 'delivered');
    if v_status not in ('delivered', 'bounced', 'queued', 'failed') then
      v_status := 'delivered';
    end if;

    if v_status <> 'failed' then
      if v_monthly_limit is not null and v_monthly_count >= v_monthly_limit then
        v_capped := true;
        exit;
      end if;

      if v_daily_limit is not null and v_today_count >= v_daily_limit then
        v_capped := true;
        exit;
      end if;
    end if;

    v_allowed := v_allowed || jsonb_build_array(v_record);

    if v_status <> 'failed' then
      v_monthly_count := v_monthly_count + 1;
      v_today_count := v_today_count + 1;
    end if;
  end loop;

  if jsonb_array_length(v_allowed) = 0 then
    if v_monthly_limit is not null
       and private.org_billable_email_count(p_organization_id, v_month_start) >= v_monthly_limit then
      raise exception 'monthly email quota exceeded' using errcode = 'P0001';
    end if;
    if v_daily_limit is not null
       and private.org_billable_emails_today(p_organization_id) >= v_daily_limit then
      raise exception 'daily email quota exceeded' using errcode = 'P0001';
    end if;
    raise exception 'email quota exceeded' using errcode = 'P0001';
  end if;

  for v_idx in 0 .. jsonb_array_length(v_allowed) - 1 loop
    v_record := v_allowed->v_idx;
    v_status := coalesce(nullif(trim(v_record->>'status'), ''), 'delivered');
    v_sent_at := coalesce((v_record->>'sent_at')::timestamptz, now());
    v_subject := coalesce(nullif(trim(v_record->>'subject'), ''), v_default_subject);
    v_to := coalesce(nullif(trim(v_record->>'to'), ''), v_default_to);

    insert into public.outbound_emails (
      organization_id,
      recipient_email,
      subject,
      status,
      sent_at,
      api_key_id
    )
    values (
      p_organization_id,
      v_to,
      v_subject,
      v_status,
      v_sent_at,
      v_api_key_id
    )
    returning * into v_row;

    v_created := v_created || jsonb_build_array(
      jsonb_build_object(
        'id', v_row.id,
        'organizationId', v_row.organization_id,
        'to', v_row.recipient_email,
        'subject', v_row.subject,
        'status', v_row.status,
        'sentAt', v_row.sent_at,
        'apiKeyId', v_row.api_key_id,
        'apiKeyLabel', v_api_key_label
      )
    );
  end loop;

  return jsonb_build_object(
    'created', v_created,
    'totalSent', private.org_billable_email_count(p_organization_id, null),
    'quotaLimit', v_monthly_limit,
    'requestedCount', v_requested,
    'capped', v_capped or jsonb_array_length(v_allowed) < v_requested
  );
end;
$$;

revoke all on function public.simulate_outbound_emails(uuid, jsonb) from public, anon;
grant execute on function public.simulate_outbound_emails(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 0023_restrict_invoices_to_admin.sql
-- ---------------------------------------------------------------------------

-- 0023 · Restrict list_organization_invoices to org admins (M3)
--
-- Previously any org member could list invoices.  Billing data should
-- only be visible to admins.

create or replace function public.list_organization_invoices(
  p_organization_id uuid,
  p_limit integer default 24,
  p_cursor text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 24), 100));
  v_cursor_created timestamptz;
  v_cursor_id uuid;
  v_rows public.organization_invoices[];
  v_items jsonb := '[]'::jsonb;
  v_row public.organization_invoices;
  v_next_cursor text := null;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_admin(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_cursor is not null and trim(p_cursor) <> '' then
    select i.invoice_created_at, i.id
      into v_cursor_created, v_cursor_id
      from public.organization_invoices i
     where i.organization_id = p_organization_id
       and i.id = trim(p_cursor)::uuid
     limit 1;
  end if;

  select array_agg(i order by i.invoice_created_at desc, i.id desc)
    into v_rows
    from (
      select *
        from public.organization_invoices i
       where i.organization_id = p_organization_id
         and (
           v_cursor_id is null
           or (i.invoice_created_at, i.id) < (v_cursor_created, v_cursor_id)
         )
       order by i.invoice_created_at desc, i.id desc
       limit v_limit + 1
    ) i;

  if v_rows is null then
    return jsonb_build_object('items', '[]'::jsonb, 'nextCursor', null);
  end if;

  if array_length(v_rows, 1) > v_limit then
    v_rows := v_rows[1:v_limit];
    v_next_cursor := v_rows[array_length(v_rows, 1)].id::text;
  end if;

  foreach v_row in array v_rows loop
    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'id', v_row.id::text,
        'number', v_row.invoice_number,
        'amountDue', v_row.amount_due,
        'amountPaid', v_row.amount_paid,
        'currency', v_row.currency,
        'status', v_row.status,
        'created', v_row.invoice_created_at,
        'hostedInvoiceUrl', v_row.hosted_url,
        'invoicePdf', v_row.invoice_pdf
      )
    );
  end loop;

  return jsonb_build_object(
    'items', v_items,
    'nextCursor', v_next_cursor
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 0024_logo_url_size_constraint.sql
-- ---------------------------------------------------------------------------

-- 0024 · Limit logo_url to 256 KB (M5 security fix)
--
-- Without a constraint, a malicious admin could store megabytes in
-- logo_url as a data-URI, bloating every query that selects from
-- organizations.  256 KB is generous for a base64-encoded workspace icon.

alter table public.organizations
  add constraint organizations_logo_url_max_size
  check (logo_url is null or octet_length(logo_url) <= 262144);

-- ---------------------------------------------------------------------------
-- 0025_index_members_user_id.sql
-- ---------------------------------------------------------------------------

-- #29 · Add index on organization_members(user_id)
--
-- The composite PK (organization_id, user_id) only helps lookups that
-- lead with organization_id.  RLS helpers (private.is_org_member,
-- private.is_org_admin, private.user_role_in_org), the JWT custom
-- access token hook, and Edge Function assertOrgAdmin all filter by
-- user_id alone.  Without a standalone index every authenticated API
-- call triggers a sequential scan on this table.

create index if not exists
  idx_organization_members_user_id
  on public.organization_members (user_id);

-- ---------------------------------------------------------------------------
-- 0026_index_invitations_email.sql
-- ---------------------------------------------------------------------------

-- #30 · Add index on organization_invitations(email)
--
-- Claim flows (claim_my_invitations, handle_auth_user_claim_invitations)
-- and invite_organization_member filter by email alone.  The existing
-- unique constraint on (organization_id, email) does not cover
-- email-only lookups — every signup / login claim triggers a full scan.

create index if not exists
  idx_organization_invitations_email
  on public.organization_invitations (email);

-- ---------------------------------------------------------------------------
-- 0027_organization_projects.sql
-- ---------------------------------------------------------------------------

-- 0027 · Organization projects (scoped workspaces with per-project membership)

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.organization_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 128),
  slug text not null check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  description text,
  visibility text not null default 'invited_only'
    check (visibility in ('invited_only')),
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create index organization_projects_org_idx
  on public.organization_projects (organization_id);

create table public.project_members (
  project_id uuid not null references public.organization_projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create index project_members_user_idx on public.project_members (user_id);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function private.is_project_member(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1
    from public.project_members pm
    where pm.project_id = p_project_id
      and pm.user_id = auth.uid()
  );
$$;

create or replace function private.is_project_owner(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1
    from public.project_members pm
    where pm.project_id = p_project_id
      and pm.user_id = auth.uid()
      and pm.role = 'owner'
  );
$$;

create or replace function private.is_project_editor(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1
    from public.project_members pm
    where pm.project_id = p_project_id
      and pm.user_id = auth.uid()
      and pm.role in ('owner', 'editor')
  );
$$;

grant execute on function private.is_project_member(uuid) to authenticated;
grant execute on function private.is_project_owner(uuid) to authenticated;
grant execute on function private.is_project_editor(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS (SELECT for project members only)
-- ---------------------------------------------------------------------------

alter table public.organization_projects enable row level security;
alter table public.project_members enable row level security;

grant select on public.organization_projects to authenticated;
grant select on public.project_members to authenticated;

drop policy if exists "org_projects_select_member" on public.organization_projects;
create policy "org_projects_select_member"
  on public.organization_projects
  for select
  to authenticated
  using (private.is_project_member(id));

drop policy if exists "project_members_select_member" on public.project_members;
create policy "project_members_select_member"
  on public.project_members
  for select
  to authenticated
  using (private.is_project_member(project_id));

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

create or replace function public.list_organization_projects(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'organization_id', p.organization_id,
          'name', p.name,
          'slug', p.slug,
          'description', p.description,
          'visibility', p.visibility,
          'created_by', p.created_by,
          'created_at', p.created_at,
          'updated_at', p.updated_at
        )
        order by p.updated_at desc
      )
      from public.organization_projects p
      inner join public.project_members pm on pm.project_id = p.id
      where p.organization_id = p_organization_id
        and pm.user_id = auth.uid()
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_organization_projects(uuid) from public, anon;
grant execute on function public.list_organization_projects(uuid) to authenticated;

create or replace function public.create_organization_project(
  p_organization_id uuid,
  p_name text,
  p_slug text default null,
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_name text := trim(p_name);
  v_slug text := nullif(trim(lower(coalesce(p_slug, p_name))), '');
  v_row public.organization_projects;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if char_length(v_name) < 1 then
    raise exception 'project name invalid' using errcode = '22023';
  end if;

  v_slug := regexp_replace(v_slug, '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  if v_slug = '' then
    v_slug := 'project';
  end if;

  insert into public.organization_projects (
    organization_id,
    name,
    slug,
    description,
    created_by
  )
  values (
    p_organization_id,
    v_name,
    v_slug,
    nullif(trim(p_description), ''),
    auth.uid()
  )
  returning * into v_row;

  insert into public.project_members (project_id, user_id, role)
  values (v_row.id, auth.uid(), 'owner');

  return jsonb_build_object(
    'id', v_row.id,
    'organization_id', v_row.organization_id,
    'name', v_row.name,
    'slug', v_row.slug,
    'description', v_row.description,
    'visibility', v_row.visibility,
    'created_by', v_row.created_by,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.create_organization_project(uuid, text, text, text)
  from public, anon;
grant execute on function public.create_organization_project(uuid, text, text, text)
  to authenticated;

create or replace function public.update_organization_project(
  p_organization_id uuid,
  p_project_id uuid,
  p_name text default null,
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_row public.organization_projects;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_project_editor(p_project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.organization_projects p
  set
    name = coalesce(nullif(trim(p_name), ''), p.name),
    description = case
      when p_description is null then p.description
      else nullif(trim(p_description), '')
    end,
    updated_at = now()
  where p.id = p_project_id
    and p.organization_id = p_organization_id
  returning * into v_row;

  if not found then
    raise exception 'project not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'organization_id', v_row.organization_id,
    'name', v_row.name,
    'slug', v_row.slug,
    'description', v_row.description,
    'visibility', v_row.visibility,
    'created_by', v_row.created_by,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.update_organization_project(uuid, uuid, text, text)
  from public, anon;
grant execute on function public.update_organization_project(uuid, uuid, text, text)
  to authenticated;

create or replace function public.delete_organization_project(
  p_organization_id uuid,
  p_project_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_project_owner(p_project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  delete from public.organization_projects p
  where p.id = p_project_id
    and p.organization_id = p_organization_id;

  if not found then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.delete_organization_project(uuid, uuid) from public, anon;
grant execute on function public.delete_organization_project(uuid, uuid) to authenticated;

create or replace function public.list_project_members(p_project_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_project_member(p_project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'project_id', pm.project_id,
          'user_id', pm.user_id,
          'email', u.email,
          'display_name', u.raw_user_meta_data ->> 'display_name',
          'role', pm.role,
          'created_at', pm.created_at
        )
        order by pm.created_at
      )
      from public.project_members pm
      inner join auth.users u on u.id = pm.user_id
      where pm.project_id = p_project_id
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_project_members(uuid) from public, anon;
grant execute on function public.list_project_members(uuid) to authenticated;

create or replace function public.add_project_member(
  p_organization_id uuid,
  p_project_id uuid,
  p_email text,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_email text := lower(trim(p_email));
  v_role text := trim(p_role);
  v_user_id uuid;
  v_row public.project_members;
  v_display_name text;
  v_user_email text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_project_owner(p_project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_role not in ('editor', 'viewer') then
    raise exception 'invalid project role' using errcode = '22023';
  end if;

  select om.user_id into v_user_id
  from public.organization_members om
  inner join auth.users u on u.id = om.user_id
  where om.organization_id = p_organization_id
    and lower(u.email) = v_email
  limit 1;

  if v_user_id is null then
    raise exception 'user not in organization' using errcode = 'P0002';
  end if;

  insert into public.project_members (project_id, user_id, role)
  values (p_project_id, v_user_id, v_role)
  on conflict (project_id, user_id) do update
    set role = excluded.role
  returning * into v_row;

  select u.email, u.raw_user_meta_data ->> 'display_name'
  into v_user_email, v_display_name
  from auth.users u
  where u.id = v_user_id;

  return jsonb_build_object(
    'project_id', v_row.project_id,
    'user_id', v_row.user_id,
    'email', v_user_email,
    'display_name', v_display_name,
    'role', v_row.role,
    'created_at', v_row.created_at
  );
end;
$$;

revoke all on function public.add_project_member(uuid, uuid, text, text)
  from public, anon;
grant execute on function public.add_project_member(uuid, uuid, text, text)
  to authenticated;

create or replace function public.update_project_member_role(
  p_organization_id uuid,
  p_project_id uuid,
  p_user_id uuid,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_role text := trim(p_role);
  v_row public.project_members;
  v_display_name text;
  v_user_email text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_project_owner(p_project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_role not in ('editor', 'viewer') then
    raise exception 'invalid project role' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.project_members
    where project_id = p_project_id
      and user_id = p_user_id
      and role = 'owner'
  ) then
    raise exception 'cannot change project owner role' using errcode = '22023';
  end if;

  update public.project_members pm
  set role = v_role
  where pm.project_id = p_project_id
    and pm.user_id = p_user_id
  returning * into v_row;

  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;

  select u.email, u.raw_user_meta_data ->> 'display_name'
  into v_user_email, v_display_name
  from auth.users u
  where u.id = p_user_id;

  return jsonb_build_object(
    'project_id', v_row.project_id,
    'user_id', v_row.user_id,
    'email', v_user_email,
    'display_name', v_display_name,
    'role', v_row.role,
    'created_at', v_row.created_at
  );
end;
$$;

revoke all on function public.update_project_member_role(uuid, uuid, uuid, text)
  from public, anon;
grant execute on function public.update_project_member_role(uuid, uuid, uuid, text)
  to authenticated;

create or replace function public.remove_project_member(
  p_organization_id uuid,
  p_project_id uuid,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_owner_count integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_project_owner(p_project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.project_members
    where project_id = p_project_id
      and user_id = p_user_id
      and role = 'owner'
  ) then
    select count(*)::integer into v_owner_count
    from public.project_members
    where project_id = p_project_id
      and role = 'owner';

    if v_owner_count <= 1 then
      raise exception 'cannot remove last project owner' using errcode = '22023';
    end if;
  end if;

  delete from public.project_members pm
  where pm.project_id = p_project_id
    and pm.user_id = p_user_id;

  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.remove_project_member(uuid, uuid, uuid)
  from public, anon;
grant execute on function public.remove_project_member(uuid, uuid, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 0028_public_api_foundation.sql
-- ---------------------------------------------------------------------------

-- 0028 · Public REST API foundation (service-role RPCs)

-- verify_organization_api_key: Bearer secret → org + key metadata (no plaintext storage).
-- ensure_api_project: idempotent default project for API workloads (slug api-default).

-- ---------------------------------------------------------------------------
-- verify_organization_api_key
-- ---------------------------------------------------------------------------

create or replace function public.verify_organization_api_key(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
set row_security = off
as $$
declare
  v_secret text := trim(p_secret);
  v_hash text;
  v_row public.organization_api_keys;
  v_can_write boolean;
begin
  if v_secret is null or v_secret = '' then
    return jsonb_build_object('ok', false, 'reason', 'missing_secret');
  end if;

  if not v_secret like 'gc\_%' escape '\' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_prefix');
  end if;

  if char_length(v_secret) < 16 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_secret');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');

  select *
    into v_row
    from public.organization_api_keys k
   where k.key_hash = v_hash
     and k.revoked_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  v_can_write := v_row.permission = 'full_access';

  update public.organization_api_keys k
     set last_used_at = now()
   where k.id = v_row.id;

  return jsonb_build_object(
    'ok', true,
    'key_id', v_row.id,
    'organization_id', v_row.organization_id,
    'permission', v_row.permission,
    'can_write', v_can_write,
    'can_read', true
  );
end;
$$;

comment on function public.verify_organization_api_key(text) is
  'Validates gc_* API key secret (SHA-256). Service role only. Updates last_used_at on success.';

revoke all on function public.verify_organization_api_key(text) from public, anon, authenticated;
grant execute on function public.verify_organization_api_key(text) to service_role;

-- ---------------------------------------------------------------------------
-- ensure_api_project
-- ---------------------------------------------------------------------------

create or replace function public.ensure_api_project(p_organization_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_row public.organization_projects;
  v_owner uuid;
begin
  if p_organization_id is null then
    raise exception 'organization_id required' using errcode = '22023';
  end if;

  select p.*
    into v_row
    from public.organization_projects p
   where p.organization_id = p_organization_id
     and p.slug = 'api-default';

  if found then
    return jsonb_build_object(
      'ok', true,
      'created', false,
      'project', jsonb_build_object(
        'id', v_row.id,
        'organization_id', v_row.organization_id,
        'name', v_row.name,
        'slug', v_row.slug
      )
    );
  end if;

  select m.user_id
    into v_owner
    from public.organization_members m
   where m.organization_id = p_organization_id
     and m.role in ('owner', 'admin')
   order by case m.role when 'owner' then 0 else 1 end, m.created_at
   limit 1;

  if v_owner is null then
    return jsonb_build_object('ok', false, 'reason', 'no_org_admin');
  end if;

  insert into public.organization_projects (
    organization_id,
    name,
    slug,
    description,
    created_by
  )
  values (
    p_organization_id,
    'API',
    'api-default',
    'Default workspace for REST API workloads',
    v_owner
  )
  returning * into v_row;

  insert into public.project_members (project_id, user_id, role)
  values (v_row.id, v_owner, 'owner')
  on conflict (project_id, user_id) do nothing;

  return jsonb_build_object(
    'ok', true,
    'created', true,
    'project', jsonb_build_object(
      'id', v_row.id,
      'organization_id', v_row.organization_id,
      'name', v_row.name,
      'slug', v_row.slug
    )
  );
end;
$$;

comment on function public.ensure_api_project(uuid) is
  'Returns org default API project (slug api-default), creating it if missing. Service role only.';

revoke all on function public.ensure_api_project(uuid) from public, anon, authenticated;
grant execute on function public.ensure_api_project(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 0029_public_api_service_grants.sql
-- ---------------------------------------------------------------------------

-- 0029 · Service role access for public API Edge + smoke tests

grant select, insert, update on table public.organization_api_keys to service_role;
grant select, insert, update on table public.organization_members to service_role;
grant select, insert, update on table public.organization_projects to service_role;
grant select, insert, update on table public.project_members to service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- 0030_public_api_rate_limits.sql
-- ---------------------------------------------------------------------------

-- 0030 · Public API per-key rate limits (fixed 1-minute windows, service role only)

create table public.api_rate_limit_windows (
  api_key_id uuid not null
    references public.organization_api_keys (id) on delete cascade,
  route_class text not null
    check (route_class in ('read', 'write')),
  window_start timestamptz not null,
  request_count integer not null default 0
    check (request_count >= 0),
  primary key (api_key_id, route_class, window_start)
);

create index api_rate_limit_windows_window_start_idx
  on public.api_rate_limit_windows (window_start);

comment on table public.api_rate_limit_windows is
  'Per API key request counts per UTC minute (read vs write buckets).';

alter table public.api_rate_limit_windows enable row level security;

create or replace function public.consume_public_api_rate_limit(
  p_api_key_id uuid,
  p_route_class text,
  p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_window timestamptz := date_trunc('minute', now());
  v_count integer;
  v_retry_after integer;
begin
  if p_api_key_id is null then
    return jsonb_build_object('ok', true);
  end if;

  if p_route_class is null or p_route_class not in ('read', 'write') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_route_class');
  end if;

  if p_limit is null or p_limit <= 0 then
    return jsonb_build_object('ok', true, 'unlimited', true);
  end if;

  delete from public.api_rate_limit_windows
   where window_start < now() - interval '3 hours';

  insert into public.api_rate_limit_windows (
    api_key_id,
    route_class,
    window_start,
    request_count
  ) values (
    p_api_key_id,
    p_route_class,
    v_window,
    1
  )
  on conflict (api_key_id, route_class, window_start)
  do update
    set request_count = public.api_rate_limit_windows.request_count + 1
  returning request_count into v_count;

  if v_count > p_limit then
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from (v_window + interval '1 minute' - now())))::integer
    );
    return jsonb_build_object(
      'ok', false,
      'reason', 'rate_limit_exceeded',
      'limit', p_limit,
      'count', v_count,
      'retry_after_seconds', v_retry_after
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'limit', p_limit,
    'count', v_count,
    'remaining', greatest(p_limit - v_count, 0)
  );
end;
$$;

comment on function public.consume_public_api_rate_limit(uuid, text, integer) is
  'Increments per-minute counter for API key; returns ok=false when limit exceeded.';

revoke all on function public.consume_public_api_rate_limit(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.consume_public_api_rate_limit(uuid, text, integer)
  to service_role;

grant select, insert, update, delete on table public.api_rate_limit_windows to service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- 0031_oss_usage_units_and_demo_runs.sql
-- ---------------------------------------------------------------------------

-- 0031 · OSS generic usage units + demo runs (public API metering primitive)

create table if not exists public.usage_unit_balances (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  available integer not null default 0 check (available >= 0),
  monthly_allowance integer not null default 0 check (monthly_allowance >= 0),
  reset_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  api_key_id uuid references public.organization_api_keys (id) on delete set null,
  event_type text not null,
  endpoint text not null,
  unit text not null default 'usage_unit',
  quantity integer not null default 1 check (quantity > 0),
  http_status integer,
  latency_ms integer,
  source text not null default 'public_api',
  metadata jsonb not null default '{}'::jsonb,
  run_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists usage_events_org_created_idx
  on public.usage_events (org_id, created_at desc);

create table if not exists public.demo_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  api_key_id uuid references public.organization_api_keys (id) on delete set null,
  status text not null default 'completed'
    check (status in ('queued', 'running', 'completed', 'failed')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  units_charged integer not null default 1 check (units_charged > 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists demo_runs_org_created_idx
  on public.demo_runs (org_id, created_at desc);

alter table public.usage_events
  add constraint usage_events_run_id_fkey
  foreign key (run_id) references public.demo_runs (id) on delete set null;

insert into public.usage_unit_balances (org_id, available, monthly_allowance)
select o.id, 100, 100
  from public.organizations o
 on conflict (org_id) do nothing;

create or replace function public.get_org_usage_unit_balance(p_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_row public.usage_unit_balances%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_org_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_row
    from public.usage_unit_balances b
   where b.org_id = p_org_id;

  if not found then
    return jsonb_build_object(
      'available', 0,
      'monthly_allowance', 0,
      'reset_at', null
    );
  end if;

  return jsonb_build_object(
    'available', v_row.available,
    'monthly_allowance', v_row.monthly_allowance,
    'reset_at', v_row.reset_at
  );
end;
$$;

revoke all on function public.get_org_usage_unit_balance(uuid) from public, anon;
grant execute on function public.get_org_usage_unit_balance(uuid) to authenticated;

create or replace function public.list_org_api_usage_events(
  p_org_id uuid,
  p_limit integer default 50,
  p_cursor timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.is_org_member(p_org_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(row_to_json(t) order by t.created_at desc)
      from (
        select
          e.id,
          e.created_at,
          e.event_type,
          e.endpoint,
          e.unit,
          e.quantity,
          e.http_status,
          e.latency_ms,
          e.api_key_id,
          e.run_id
        from public.usage_events e
        where e.org_id = p_org_id
          and e.api_key_id is not null
          and (p_cursor is null or e.created_at < p_cursor)
        order by e.created_at desc
        limit greatest(1, least(coalesce(p_limit, 50), 200))
      ) t
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_org_api_usage_events(uuid, integer, timestamptz)
  from public, anon;
grant execute on function public.list_org_api_usage_events(uuid, integer, timestamptz)
  to authenticated;

create or replace function public.submit_public_demo_run(
  p_org_id uuid,
  p_api_key_id uuid,
  p_input jsonb default '{}'::jsonb,
  p_units integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_balance public.usage_unit_balances%rowtype;
  v_run public.demo_runs%rowtype;
  v_message text;
  v_output jsonb;
  v_event_id uuid;
begin
  if p_units < 1 then
    raise exception 'invalid units' using errcode = '22023';
  end if;

  select * into v_balance
    from public.usage_unit_balances b
   where b.org_id = p_org_id
     for update;

  if not found then
    raise exception 'usage unit balance not found' using errcode = 'P0001';
  end if;

  if v_balance.available < p_units then
    raise exception 'insufficient usage units' using errcode = 'P0001';
  end if;

  update public.usage_unit_balances
     set available = available - p_units,
         updated_at = now()
   where org_id = p_org_id;

  v_message := coalesce(nullif(trim(p_input ->> 'message'), ''), 'hello from demo run');

  v_output := jsonb_build_object(
    'echo', v_message,
    'processed_at', now(),
    'units_charged', p_units
  );

  insert into public.demo_runs (
    org_id,
    api_key_id,
    status,
    input,
    output,
    units_charged,
    completed_at
  )
  values (
    p_org_id,
    p_api_key_id,
    'completed',
    coalesce(p_input, '{}'::jsonb),
    v_output,
    p_units,
    now()
  )
  returning * into v_run;

  insert into public.usage_events (
    org_id,
    api_key_id,
    event_type,
    endpoint,
    unit,
    quantity,
    http_status,
    source,
    metadata,
    run_id
  )
  values (
    p_org_id,
    p_api_key_id,
    'demo_run',
    'POST /v1/demo-runs',
    'usage_unit',
    p_units,
    200,
    'public_api',
    jsonb_build_object('run_id', v_run.id),
    v_run.id
  )
  returning id into v_event_id;

  return jsonb_build_object(
    'id', v_run.id,
    'status', v_run.status,
    'output', v_run.output,
    'units_charged', v_run.units_charged,
    'usage_event_id', v_event_id
  );
end;
$$;

revoke all on function public.submit_public_demo_run(uuid, uuid, jsonb, integer)
  from public, anon, authenticated;
grant execute on function public.submit_public_demo_run(uuid, uuid, jsonb, integer)
  to service_role;

alter table public.usage_unit_balances enable row level security;
alter table public.usage_events enable row level security;
alter table public.demo_runs enable row level security;

revoke all on table public.usage_unit_balances from public, anon, authenticated;
revoke all on table public.usage_events from public, anon, authenticated;
revoke all on table public.demo_runs from public, anon, authenticated;

grant select, insert, update, delete on table public.usage_unit_balances to service_role;
grant select, insert, update, delete on table public.usage_events to service_role;
grant select, insert, update, delete on table public.demo_runs to service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- 0032_oss_usage_units_org_bootstrap.sql
-- ---------------------------------------------------------------------------

-- 0032 · Seed usage unit balance on workspace create; harden ensure_api_project races

-- ---------------------------------------------------------------------------
-- create_organization: starter sandbox quota for new workspaces
-- ---------------------------------------------------------------------------

create or replace function public.create_organization(p_name text, p_slug text)
returns public.organizations
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_org public.organizations;
  v_uid uuid := auth.uid();
  v_name text := trim(p_name);
  v_slug text := lower(trim(p_slug));
  v_starter_usage_units integer := 100;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not exists (select 1 from auth.users u where u.id = v_uid) then
    raise exception 'session stale: sign out and sign in again' using errcode = '28000';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 64 then
    raise exception 'workspace name invalid' using errcode = '22023';
  end if;

  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(v_slug) < 2
     or char_length(v_slug) > 48 then
    raise exception 'workspace slug invalid' using errcode = '22023';
  end if;

  insert into public.organizations (name, slug)
  values (v_name, v_slug)
  returning * into v_org;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_org.id, v_uid, 'owner');

  insert into public.organization_activation (organization_id, status)
  values (v_org.id, 'pending')
  on conflict (organization_id) do nothing;

  insert into public.usage_unit_balances (org_id, available, monthly_allowance)
  values (v_org.id, v_starter_usage_units, v_starter_usage_units)
  on conflict (org_id) do nothing;

  return v_org;
exception
  when unique_violation then
    raise exception 'workspace slug taken' using errcode = '23505';
end;
$$;

-- ---------------------------------------------------------------------------
-- ensure_api_project: tolerate concurrent api-default creation
-- ---------------------------------------------------------------------------

create or replace function public.ensure_api_project(p_organization_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_row public.organization_projects;
  v_owner uuid;
begin
  if p_organization_id is null then
    raise exception 'organization_id required' using errcode = '22023';
  end if;

  select p.*
    into v_row
    from public.organization_projects p
   where p.organization_id = p_organization_id
     and p.slug = 'api-default';

  if found then
    return jsonb_build_object(
      'ok', true,
      'created', false,
      'project', jsonb_build_object(
        'id', v_row.id,
        'organization_id', v_row.organization_id,
        'name', v_row.name,
        'slug', v_row.slug
      )
    );
  end if;

  select m.user_id
    into v_owner
    from public.organization_members m
   where m.organization_id = p_organization_id
     and m.role in ('owner', 'admin')
   order by case m.role when 'owner' then 0 else 1 end, m.created_at
   limit 1;

  if v_owner is null then
    return jsonb_build_object('ok', false, 'reason', 'no_org_admin');
  end if;

  begin
    insert into public.organization_projects (
      organization_id,
      name,
      slug,
      description,
      created_by
    )
    values (
      p_organization_id,
      'API',
      'api-default',
      'Default workspace for REST API workloads',
      v_owner
    )
    returning * into v_row;

    insert into public.project_members (project_id, user_id, role)
    values (v_row.id, v_owner, 'owner')
    on conflict (project_id, user_id) do nothing;
  exception
    when unique_violation then
      select p.*
        into v_row
        from public.organization_projects p
       where p.organization_id = p_organization_id
         and p.slug = 'api-default';

      if not found then
        raise;
      end if;
  end;

  return jsonb_build_object(
    'ok', true,
    'created', true,
    'project', jsonb_build_object(
      'id', v_row.id,
      'organization_id', v_row.organization_id,
      'name', v_row.name,
      'slug', v_row.slug
    )
  );
end;
$$;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- 0033_block_owner_member_insert.sql
-- ---------------------------------------------------------------------------

-- 0033 · Block owner privilege escalation via direct member INSERT
--
-- UPDATE policy already forbids role = 'owner', but INSERT only checked
-- private.is_org_admin. An org admin could PostgREST-insert a co-owner and
-- seize workspace control without going through create_organization.
--
-- Fix:
-- 1. Column CHECK so role values stay in the known set (defense in depth).
-- 2. Align INSERT WITH CHECK with UPDATE: only 'admin' | 'member'.
--
-- Legitimate owner rows still come from security-definer RPCs
-- (create_organization, claim_my_invitations paths that insert owner only via
-- create_organization). Those bypass RLS; the CHECK still allows 'owner'.

alter table public.organization_members
  drop constraint if exists organization_members_role_check;

alter table public.organization_members
  add constraint organization_members_role_check
  check (role in ('owner', 'admin', 'member'));

drop policy if exists "org_members_insert_admin" on public.organization_members;
create policy "org_members_insert_admin"
  on public.organization_members
  for insert
  to authenticated
  with check (
    private.is_org_admin(organization_id)
    and role in ('admin', 'member')
  );

-- ---------------------------------------------------------------------------
-- 0034_lock_billing_plan_writes.sql
-- ---------------------------------------------------------------------------

-- 0034 · Lock billing plan/seat writes from authenticated clients
--
-- Two bypasses existed:
-- 1. orgs_update_admin allowed PATCH of any organizations column, including
--    plan_id / seats_limit (free paid-tier upgrade via PostgREST).
-- 2. update_organization_plan was EXECUTE-granted to authenticated and only
--    checked is_org_admin — no payment/mock gate.
--
-- Fix:
-- - Column-scoped UPDATE: clients may still edit name / logo_url.
-- - update_organization_plan is service_role only. Mock/CI billing calls it
--   through Edge Function billing-sync-mock-plan (JWT + assertOrgAdmin +
--   BILLING_PROVIDER gate). ЮKassa continues via apply_billing_subscription.

revoke update on public.organizations from authenticated;
grant update (name, logo_url) on public.organizations to authenticated;

comment on column public.organizations.plan_id is
  'Commercial plan tier; writable only via billing RPCs (service_role).';
comment on column public.organizations.seats_limit is
  'Seat cap; writable only via billing RPCs (service_role).';

create or replace function public.update_organization_plan(
  p_organization_id uuid,
  p_plan_id text,
  p_seats_limit integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_plan_id text := lower(trim(p_plan_id));
  v_row public.organizations;
  v_seats_limit integer;
begin
  -- Authorization is EXECUTE grant (service_role) + Edge Function admin check.
  if v_plan_id not in ('free', 'pro', 'team') then
    raise exception 'invalid plan id' using errcode = '22023';
  end if;

  if v_plan_id = 'team' and p_seats_limit is not null then
    v_seats_limit := greatest(1, least(p_seats_limit, 50));
  else
    v_seats_limit := private.seat_limit_for_plan(v_plan_id);
  end if;

  update public.organizations o
     set plan_id = v_plan_id,
         seats_limit = v_seats_limit
   where o.id = p_organization_id
   returning * into v_row;

  if v_row.id is null then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'plan_id', v_row.plan_id,
    'seats_limit', v_row.seats_limit,
    'seats_used', private.org_seats_used(p_organization_id)
  );
end;
$$;

revoke all on function public.update_organization_plan(uuid, text, integer)
  from public, anon, authenticated;

grant execute on function public.update_organization_plan(uuid, text, integer)
  to service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- 0035_restrict_invoice_select_to_admin.sql
-- ---------------------------------------------------------------------------

-- 0035 · Restrict organization_invoices SELECT to org admins
--
-- Migration 0023 already gates list_organization_invoices RPC to
-- private.is_org_admin. Direct PostgREST SELECT still used
-- org_invoices_select_member (any member), so invoice amounts/PDF URLs
-- leaked to non-admins via /rest/v1/organization_invoices.

drop policy if exists "org_invoices_select_member" on public.organization_invoices;

drop policy if exists "org_invoices_select_admin" on public.organization_invoices;
create policy "org_invoices_select_admin"
  on public.organization_invoices
  for select
  to authenticated
  using (private.is_org_admin(organization_id));

comment on table public.organization_invoices is
  'Provider invoice mirror; SELECT limited to org owner/admin (RPC list_organization_invoices matches).';
