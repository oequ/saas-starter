-- 0001 · Partner program schema, RLS (P-001), unique event_id (P-002), financial RPC REVOKE
-- Executable money logic for v1 tests is PartnerEngine (DOGFOOD DG-007). This file is the contract.

create schema if not exists partner;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table partner.partners (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  legal_type text not null check (legal_type in ('npd', 'ip', 'company')),
  inn text not null,
  status text not null check (status in ('approved', 'active', 'suspended', 'terminated')),
  created_at timestamptz not null default now()
);

-- Same membership idea as public.organization_members (Core snapshot).
create table partner.partner_users (
  partner_id uuid not null references partner.partners (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (partner_id, user_id)
);

create table partner.agreements (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references partner.partners (id) on delete restrict,
  agreement_reference text not null,
  signed_at timestamptz not null default now()
);

create table partner.referral_links (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references partner.partners (id) on delete restrict,
  code text not null unique,
  created_at timestamptz not null default now(),
  constraint referral_code_shape check (code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$')
);

create table partner.referral_touches (
  id uuid primary key default gen_random_uuid(),
  referral_link_id uuid not null references partner.referral_links (id) on delete restrict,
  partner_id uuid not null references partner.partners (id) on delete restrict,
  visitor_key text not null,
  occurred_at timestamptz not null
);

create table partner.customer_attributions (
  id uuid primary key default gen_random_uuid(),
  customer_id text not null unique,
  commercial_account_id text not null,
  partner_id uuid not null references partner.partners (id) on delete restrict,
  referral_link_id uuid not null references partner.referral_links (id) on delete restrict,
  touch_id uuid not null references partner.referral_touches (id) on delete restrict,
  attributed_at timestamptz not null,
  locked boolean not null default true
);

create table partner.attribution_corrections (
  id uuid primary key default gen_random_uuid(),
  attribution_id uuid not null references partner.customer_attributions (id) on delete restrict,
  previous_partner_id uuid not null references partner.partners (id),
  new_partner_id uuid not null references partner.partners (id),
  reason text not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  constraint attribution_correction_reason_present check (char_length(reason) > 0)
);

create table partner.commission_rules (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  version int not null,
  rate_bps int not null,
  duration_months int not null,
  hold_days int not null,
  effective_from timestamptz not null,
  unique (code, version)
);

insert into partner.commission_rules (code, version, rate_bps, duration_months, hold_days, effective_from)
values ('gorecore-partner-v1', 1, 2000, 12, 30, '1970-01-01T00:00:00Z');

create table partner.commerce_events (
  event_id text primary key,
  event_type text not null check (event_type in (
    'CustomerRegistered',
    'PaymentSucceeded',
    'RefundSucceeded',
    'CommercialAccountClosed'
  )),
  payload jsonb not null,
  received_at timestamptz not null default now()
);

create table partner.commissions (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique,
  partner_id uuid not null references partner.partners (id) on delete restrict,
  customer_id text not null,
  commercial_account_id text not null,
  payment_id text not null,
  order_id text not null,
  payment_event_id text not null references partner.commerce_events (event_id),
  rule_id uuid not null references partner.commission_rules (id),
  rate_bps int not null,
  qualifying_amount bigint not null,
  commission_amount bigint not null,
  currency text not null check (currency = 'RUB'),
  created_at timestamptz not null,
  constraint commission_public_id_shape check (public_id ~ '^COM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$')
);

create table partner.commission_adjustments (
  id uuid primary key default gen_random_uuid(),
  commission_id uuid not null references partner.commissions (id) on delete restrict,
  refund_event_id text not null references partner.commerce_events (event_id),
  amount bigint not null,
  created_at timestamptz not null default now(),
  constraint adjustment_is_negative check (amount < 0)
);

create table partner.payouts (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references partner.partners (id) on delete restrict,
  amount bigint not null,
  paid_at timestamptz not null,
  reference text not null,
  note text,
  created_at timestamptz not null default now()
);

create table partner.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references partner.partners (id) on delete restrict,
  kind text not null check (kind in ('accrual', 'adjustment', 'payout')),
  amount bigint not null,
  status text not null check (status in ('pending', 'available', 'paid')),
  event_id text unique,
  commission_id uuid references partner.commissions (id),
  payout_id uuid references partner.payouts (id),
  hold_until timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  constraint ledger_kind_xor check (
    (kind = 'accrual' and commission_id is not null and payout_id is null and event_id is not null)
    or (kind = 'adjustment' and commission_id is not null and payout_id is null and event_id is not null)
    or (kind = 'payout' and payout_id is not null and commission_id is null)
  )
);

create table partner.payout_items (
  id uuid primary key default gen_random_uuid(),
  payout_id uuid not null references partner.payouts (id) on delete restrict,
  ledger_entry_id uuid not null references partner.ledger_entries (id) on delete restrict,
  unique (payout_id, ledger_entry_id),
  unique (ledger_entry_id)
);

create table partner.closed_commercial_accounts (
  commercial_account_id text primary key,
  closed_at timestamptz not null,
  event_id text not null references partner.commerce_events (event_id)
);

-- ---------------------------------------------------------------------------
-- RLS P-001 (privilege layer: SELECT only; writes via financial RPCs / service_role)
-- ---------------------------------------------------------------------------

alter table partner.partners enable row level security;
alter table partner.partner_users enable row level security;
alter table partner.agreements enable row level security;
alter table partner.referral_links enable row level security;
alter table partner.referral_touches enable row level security;
alter table partner.customer_attributions enable row level security;
alter table partner.attribution_corrections enable row level security;
alter table partner.commission_rules enable row level security;
alter table partner.commerce_events enable row level security;
alter table partner.commissions enable row level security;
alter table partner.commission_adjustments enable row level security;
alter table partner.payouts enable row level security;
alter table partner.ledger_entries enable row level security;
alter table partner.payout_items enable row level security;
alter table partner.closed_commercial_accounts enable row level security;
alter table partner.core_baseline enable row level security;

grant select on partner.partners to authenticated;
grant select on partner.partner_users to authenticated;
grant select on partner.agreements to authenticated;
grant select on partner.referral_links to authenticated;
grant select on partner.commissions to authenticated;
grant select on partner.commission_adjustments to authenticated;
grant select on partner.ledger_entries to authenticated;
grant select on partner.payouts to authenticated;
grant select on partner.payout_items to authenticated;
grant select on partner.commission_rules to authenticated;

create policy partners_select_member on partner.partners
  for select to authenticated
  using (
    exists (
      select 1 from partner.partner_users u
       where u.partner_id = partners.id
         and u.user_id = auth.uid()
    )
  );

create policy partner_users_select_self on partner.partner_users
  for select to authenticated
  using (user_id = auth.uid());

create policy agreements_select_member on partner.agreements
  for select to authenticated
  using (
    exists (
      select 1 from partner.partner_users u
       where u.partner_id = agreements.partner_id
         and u.user_id = auth.uid()
    )
  );

create policy referral_links_select_member on partner.referral_links
  for select to authenticated
  using (
    exists (
      select 1 from partner.partner_users u
       where u.partner_id = referral_links.partner_id
         and u.user_id = auth.uid()
    )
  );

create policy commissions_select_member on partner.commissions
  for select to authenticated
  using (
    exists (
      select 1 from partner.partner_users u
       where u.partner_id = commissions.partner_id
         and u.user_id = auth.uid()
    )
  );

create policy ledger_select_member on partner.ledger_entries
  for select to authenticated
  using (
    exists (
      select 1 from partner.partner_users u
       where u.partner_id = ledger_entries.partner_id
         and u.user_id = auth.uid()
    )
  );

create policy payouts_select_member on partner.payouts
  for select to authenticated
  using (
    exists (
      select 1 from partner.partner_users u
       where u.partner_id = payouts.partner_id
         and u.user_id = auth.uid()
    )
  );

create policy payout_items_select_member on partner.payout_items
  for select to authenticated
  using (
    exists (
      select 1
        from partner.payouts p
        join partner.partner_users u on u.partner_id = p.partner_id
       where p.id = payout_items.payout_id
         and u.user_id = auth.uid()
    )
  );

create policy adjustments_select_member on partner.commission_adjustments
  for select to authenticated
  using (
    exists (
      select 1
        from partner.commissions c
        join partner.partner_users u on u.partner_id = c.partner_id
       where c.id = commission_adjustments.commission_id
         and u.user_id = auth.uid()
    )
  );

create policy rules_select_authenticated on partner.commission_rules
  for select to authenticated
  using (true);

-- Commerce event payloads stay off authenticated (no customer traffic dump).
-- Attribution / touches: no SELECT grant to authenticated (engine/admin only).

-- ---------------------------------------------------------------------------
-- Financial RPCs — stubs (DG-007). REVOKE from anon/authenticated. GRANT service_role.
-- ---------------------------------------------------------------------------

create or replace function partner.ingest_commerce_event(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = partner
as $$
begin
  raise exception 'partner.ingest_commerce_event is service_role only; v1 executable spec is PartnerEngine';
end;
$$;

create or replace function partner.release_eligible_ledger(as_of timestamptz default now())
returns int
language plpgsql
security definer
set search_path = partner
as $$
begin
  raise exception 'partner.release_eligible_ledger is service_role only; v1 executable spec is PartnerEngine';
end;
$$;

create or replace function partner.record_payout(
  p_partner_id uuid,
  p_amount bigint,
  p_paid_at timestamptz,
  p_reference text,
  p_note text,
  p_ledger_entry_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = partner
as $$
begin
  raise exception 'partner.record_payout is service_role only; v1 executable spec is PartnerEngine';
end;
$$;

create or replace function partner.correct_attribution(
  p_customer_id text,
  p_new_partner_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = partner
as $$
begin
  raise exception 'partner.correct_attribution is service_role only; requires reason (P-004)';
end;
$$;

revoke all on function partner.ingest_commerce_event(jsonb) from public, anon, authenticated;
revoke all on function partner.release_eligible_ledger(timestamptz) from public, anon, authenticated;
revoke all on function partner.record_payout(uuid, bigint, timestamptz, text, text, uuid[]) from public, anon, authenticated;
revoke all on function partner.correct_attribution(text, uuid, text) from public, anon, authenticated;

grant execute on function partner.ingest_commerce_event(jsonb) to service_role;
grant execute on function partner.release_eligible_ledger(timestamptz) to service_role;
grant execute on function partner.record_payout(uuid, bigint, timestamptz, text, text, uuid[]) to service_role;
grant execute on function partner.correct_attribution(text, uuid, text) to service_role;
