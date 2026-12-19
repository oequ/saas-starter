-- Fixture: tenant table without RLS. Expected CRITICAL GC-003.
create table public.organizations (
  id uuid primary key,
  slug text not null
);

create table public.organization_members (
  organization_id uuid not null,
  user_id uuid not null,
  primary key (organization_id, user_id)
);
