-- 0000 · Core snapshot marker (Dogfood 2A)
-- Copied convention: org membership + member-only SELECT RLS from
-- core-snapshot/0001_init_orgs.sql (workspace SHA in CORE_BASELINE.md).
-- This file does not recreate public.organizations. Partners live in schema partner.

create schema if not exists partner;

create table if not exists partner.core_baseline (
  sha text primary key,
  snapshot_at timestamptz not null,
  source text not null
);

insert into partner.core_baseline (sha, snapshot_at, source)
values (
  '772fc49ec8cfb5382c4289ef329a0971475be7be',
  '2026-09-02T00:00:00Z',
  'github.com/oequ/saas-starter'
)
on conflict (sha) do nothing;

comment on schema partner is
  'Partner program. Isolation via partner_users, same idea as organization_members.';
