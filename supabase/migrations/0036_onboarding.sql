-- ---------------------------------------------------------------------------
-- 0036_server_authoritative_onboarding.sql
-- ---------------------------------------------------------------------------

-- 0036 · Explicit legal boundary and backend-selected onboarding destination

create table public.legal_document_versions (
  document_type text primary key
    check (document_type in ('terms', 'privacy')),
  version text not null check (char_length(trim(version)) > 0),
  published_at timestamptz not null
);

insert into public.legal_document_versions (document_type, version, published_at)
values
  ('terms', '2026-08-31', '2026-08-31T00:00:00Z'),
  ('privacy', '2026-08-31', '2026-08-31T00:00:00Z');

alter table public.legal_document_versions enable row level security;
grant select on public.legal_document_versions to anon, authenticated;

drop policy if exists "legal_versions_select_all" on public.legal_document_versions;
create policy "legal_versions_select_all"
  on public.legal_document_versions
  for select
  to anon, authenticated
  using (true);

create table public.legal_acceptances (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references auth.users (id) on delete cascade,
  terms_version text not null,
  privacy_version text not null,
  accepted_at timestamptz not null default statement_timestamp(),
  source text not null check (source in ('email_otp_signup', 'email_password_signup', 'authenticated_flow')),
  unique (subject_id, terms_version, privacy_version)
);

alter table public.legal_acceptances enable row level security;
grant select on public.legal_acceptances to authenticated;

drop policy if exists "legal_acceptances_select_own" on public.legal_acceptances;
create policy "legal_acceptances_select_own"
  on public.legal_acceptances
  for select
  to authenticated
  using (subject_id = auth.uid());

create table public.external_verified_email_evidence (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references auth.users (id) on delete cascade,
  provider text not null,
  provider_subject text not null,
  email text not null check (email = lower(email)),
  provider_verified_at timestamptz,
  validated_at timestamptz not null default statement_timestamp(),
  unique (provider, provider_subject)
);

alter table public.external_verified_email_evidence enable row level security;
revoke all on table public.external_verified_email_evidence
  from public, anon, authenticated;
grant select, insert, update, delete on table public.external_verified_email_evidence
  to service_role;

create or replace function private.has_current_legal_acceptance(p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1
      from public.legal_acceptances a
     where a.subject_id = p_subject_id
       and a.terms_version = (
         select v.version
           from public.legal_document_versions v
          where v.document_type = 'terms'
       )
       and a.privacy_version = (
         select v.version
           from public.legal_document_versions v
          where v.document_type = 'privacy'
       )
  );
$$;

create or replace function private.has_backend_verified_email(p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
set row_security = off
as $$
  select exists (
    select 1
      from auth.users u
     where u.id = p_subject_id
       and u.email is not null
       and u.email <> ''
       and (
         u.email_confirmed_at is not null
         or exists (
           select 1
             from public.external_verified_email_evidence e
            where e.subject_id = u.id
              and e.email = lower(u.email)
         )
       )
  );
$$;

revoke all on function private.has_current_legal_acceptance(uuid)
  from public, anon, authenticated;
revoke all on function private.has_backend_verified_email(uuid)
  from public, anon, authenticated;

create or replace function public.get_current_legal_document_versions()
returns jsonb
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select jsonb_build_object(
    'terms', max(version) filter (where document_type = 'terms'),
    'privacy', max(version) filter (where document_type = 'privacy')
  )
  from public.legal_document_versions;
$$;

revoke all on function public.get_current_legal_document_versions()
  from public;
grant execute on function public.get_current_legal_document_versions()
  to anon, authenticated;

create or replace function public.handle_auth_user_legal_acceptance()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_requested jsonb := new.raw_user_meta_data -> 'gorecore_legal_acceptance';
  v_terms text;
  v_privacy text;
begin
  if v_requested is null then
    return new;
  end if;

  select version into v_terms
    from public.legal_document_versions
   where document_type = 'terms';
  select version into v_privacy
    from public.legal_document_versions
   where document_type = 'privacy';

  if v_requested ->> 'terms' is distinct from v_terms
     or v_requested ->> 'privacy' is distinct from v_privacy then
    raise exception 'legal document version stale' using errcode = '22023';
  end if;

  insert into public.legal_acceptances (
    subject_id,
    terms_version,
    privacy_version,
    accepted_at,
    source
  )
  values (
    new.id,
    v_terms,
    v_privacy,
    statement_timestamp(),
    case when v_requested ->> 'method' = 'otp'
      then 'email_otp_signup' else 'email_password_signup' end
  )
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_legal_acceptance on auth.users;
create trigger on_auth_user_legal_acceptance
  after insert on auth.users
  for each row
  execute function public.handle_auth_user_legal_acceptance();

-- Invitation membership is now an explicit post-consent operation.
drop trigger if exists on_auth_user_claim_invitations on auth.users;
revoke all on function public.claim_my_invitations()
  from public, anon, authenticated;

create or replace function public.get_my_legal_acceptance()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_acceptance public.legal_acceptances;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select a.* into v_acceptance
    from public.legal_acceptances a
   where a.subject_id = v_uid
     and a.terms_version = (
       select v.version
         from public.legal_document_versions v
        where v.document_type = 'terms'
     )
     and a.privacy_version = (
       select v.version
         from public.legal_document_versions v
        where v.document_type = 'privacy'
     )
   order by a.accepted_at desc
   limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'terms', v_acceptance.terms_version,
    'privacy', v_acceptance.privacy_version,
    'subject_id', v_acceptance.subject_id,
    'accepted_at', v_acceptance.accepted_at
  );
end;
$$;

revoke all on function public.get_my_legal_acceptance()
  from public, anon;
grant execute on function public.get_my_legal_acceptance()
  to authenticated;

create or replace function public.accept_current_legal_documents(
  p_terms_version text,
  p_privacy_version text
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_terms text;
  v_privacy text;
  v_acceptance public.legal_acceptances;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select version into v_terms
    from public.legal_document_versions
   where document_type = 'terms';
  select version into v_privacy
    from public.legal_document_versions
   where document_type = 'privacy';

  if p_terms_version is distinct from v_terms
     or p_privacy_version is distinct from v_privacy then
    raise exception 'legal document version stale' using errcode = '22023';
  end if;

  insert into public.legal_acceptances (
    subject_id,
    terms_version,
    privacy_version,
    accepted_at,
    source
  )
  values (
    v_uid,
    v_terms,
    v_privacy,
    statement_timestamp(),
    'authenticated_flow'
  )
  on conflict (subject_id, terms_version, privacy_version)
  do nothing;

  select a.* into v_acceptance
    from public.legal_acceptances a
   where a.subject_id = v_uid
     and a.terms_version = v_terms
     and a.privacy_version = v_privacy;

  return jsonb_build_object(
    'terms', v_acceptance.terms_version,
    'privacy', v_acceptance.privacy_version,
    'subject_id', v_acceptance.subject_id,
    'accepted_at', v_acceptance.accepted_at
  );
end;
$$;

revoke all on function public.accept_current_legal_documents(text, text)
  from public, anon;
grant execute on function public.accept_current_legal_documents(text, text)
  to authenticated;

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
    select 1
      from public.organization_invitations i
     where i.organization_id = p_organization_id
       and i.email = v_email
  ) or exists (
    select 1
      from public.organization_members m
      join auth.users u on u.id = m.user_id
     where m.organization_id = p_organization_id
       and lower(u.email) = v_email
  ) then
    raise exception 'invite conflict' using errcode = '23505';
  end if;

  perform private.assert_org_seat_available(p_organization_id);

  insert into public.organization_invitations (
    organization_id,
    email,
    role,
    invited_by
  )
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

create or replace function public.resolve_onboarding_destination()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_member record;
  v_invitation record;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not private.has_current_legal_acceptance(v_uid) then
    raise exception 'onboarding legal acceptance required' using errcode = '42501';
  end if;
  if not private.has_backend_verified_email(v_uid) then
    raise exception 'backend verified email required' using errcode = '42501';
  end if;

  select lower(u.email) into v_email
    from auth.users u
   where u.id = v_uid;

  select o.id, o.slug into v_member
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = v_uid
   order by m.created_at, o.id
   limit 1;

  if found then
    return jsonb_build_object(
      'kind', 'membership',
      'organization_id', v_member.id,
      'organization_slug', v_member.slug
    );
  end if;

  select i.id, o.id as organization_id, o.slug, o.name
    into v_invitation
    from public.organization_invitations i
    join public.organizations o on o.id = i.organization_id
   where i.email = v_email
   order by i.created_at, i.id
   limit 1;

  if found then
    return jsonb_build_object(
      'kind', 'invitation',
      'invitation_id', v_invitation.id,
      'organization_id', v_invitation.organization_id,
      'organization_slug', v_invitation.slug,
      'organization_name', v_invitation.name
    );
  end if;

  return jsonb_build_object('kind', 'workspace_required');
end;
$$;

revoke all on function public.resolve_onboarding_destination()
  from public, anon;
grant execute on function public.resolve_onboarding_destination()
  to authenticated;

create or replace function public.claim_onboarding_invitation(
  p_invitation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_invitation public.organization_invitations;
  v_org public.organizations;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not private.has_current_legal_acceptance(v_uid) then
    raise exception 'onboarding legal acceptance required' using errcode = '42501';
  end if;
  if not private.has_backend_verified_email(v_uid) then
    raise exception 'backend verified email required' using errcode = '42501';
  end if;

  select lower(u.email) into v_email
    from auth.users u
   where u.id = v_uid;

  select i.* into v_invitation
    from public.organization_invitations i
   where i.id = p_invitation_id
     and i.email = v_email
   for update;

  if not found then
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;

  delete from public.organization_invitations i
   where i.id = v_invitation.id;

  if not exists (
    select 1
      from public.organization_members m
     where m.organization_id = v_invitation.organization_id
       and m.user_id = v_uid
  ) then
    perform private.assert_org_seat_available(v_invitation.organization_id);
    insert into public.organization_members (organization_id, user_id, role)
    values (v_invitation.organization_id, v_uid, v_invitation.role);
  end if;

  select o.* into v_org
    from public.organizations o
   where o.id = v_invitation.organization_id;

  return to_jsonb(v_org);
end;
$$;

revoke all on function public.claim_onboarding_invitation(uuid)
  from public, anon;
grant execute on function public.claim_onboarding_invitation(uuid)
  to authenticated;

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
  if not private.has_current_legal_acceptance(v_uid) then
    raise exception 'onboarding legal acceptance required' using errcode = '42501';
  end if;
  if not private.has_backend_verified_email(v_uid) then
    raise exception 'backend verified email required' using errcode = '42501';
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

notify pgrst, 'reload schema';
