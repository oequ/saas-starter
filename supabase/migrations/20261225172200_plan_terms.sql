-- Optional, per-installation price book. Empty means the original checkout is still in use.
-- A revision is immutable. Append a higher disabled revision to close sales.
create function private.valid_plan_limits(p_limits jsonb)
returns boolean language sql immutable strict set search_path = '' as $$
  select case when jsonb_typeof(p_limits) <> 'object' then false else
    not exists (
      select from jsonb_each(p_limits) f
      where f.key !~ '^[a-z][a-z0-9_.-]{0,62}$'
         or jsonb_typeof(f.value) <> 'number'
         or f.value::text !~ '^[1-9][0-9]{0,8}$'
    ) end;
$$;

create table private.plan_versions (
  plan_key text not null check (plan_key ~ '^[a-z][a-z0-9_-]{0,47}$'),
  revision integer not null check (revision > 0),
  title text not null check (length(btrim(title)) between 1 and 100),
  amount_minor integer not null check (amount_minor between 1 and 999999999),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  period_hours integer not null check (period_hours between 1 and 87840),
  seats integer not null check (seats between 1 and 50),
  personal jsonb not null default '{}' check (private.valid_plan_limits(personal)),
  workspace jsonb not null default '{}' check (private.valid_plan_limits(workspace)),
  -- Explicit projection for applications that still use the original workspace summary.
  legacy_tier text not null default 'free' check (legacy_tier in ('free','pro','team')),
  enabled boolean not null default true,
  primary key (plan_key,revision)
);
create function private.preserve_plan_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Append a new plan revision' using errcode = '55000';
end $$;
create trigger preserve_plan_version before update or delete on private.plan_versions
for each row execute function private.preserve_plan_version();

create table private.plan_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  buyer_id uuid not null,
  plan_key text not null,
  revision integer not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (plan_key,revision) references private.plan_versions
);
create index plan_orders_org on private.plan_orders(organization_id);
create table private.plan_receipts (
  order_id uuid primary key references private.plan_orders on delete cascade,
  payment_id text not null unique check (length(payment_id) between 1 and 200 and btrim(payment_id)=payment_id),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at)
);
create table private.plan_usage (
  organization_id uuid not null references public.organizations on delete cascade,
  operation_id uuid not null,
  order_id uuid not null references private.plan_receipts on delete cascade,
  actor_id uuid not null,
  feature text not null,
  units integer not null check (units > 0),
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id,operation_id)
);
create index plan_usage_total on private.plan_usage(order_id,feature);
alter table private.plan_versions enable row level security;
alter table private.plan_orders enable row level security;
alter table private.plan_receipts enable row level security;
alter table private.plan_usage enable row level security;
revoke all on private.plan_versions, private.plan_orders, private.plan_receipts, private.plan_usage
  from public, anon, authenticated, service_role;

-- Null distinguishes an unconfigured installation from a closed catalog.
create function public.list_plan_versions() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when exists(select from private.plan_versions) then
    coalesce(jsonb_agg(to_jsonb(p) - 'enabled' - 'legacy_tier' order by plan_key)
             filter (where enabled), '[]'::jsonb) end
  from (select distinct on (plan_key) * from private.plan_versions order by plan_key, revision desc) p;
$$;

create function public.open_plan_order(p_org uuid, p_plan text, p_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v private.plan_versions%rowtype;
  order_id uuid;
begin
  if private.is_org_admin(p_org) is not true then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if not exists(select from private.plan_versions) then
    if p_revision is not null then raise exception 'Catalog unavailable' using errcode='22023'; end if;
    return null;
  end if;
  select * into v from private.plan_versions where plan_key=p_plan order by revision desc limit 1;
  if not found or not v.enabled or v.revision is distinct from p_revision or v.currency <> 'RUB' then
    raise exception 'Offer unavailable or stale' using errcode='22023';
  end if;
  if exists(select from public.organization_billing where organization_id=p_org
            and subscription_status='active' and current_period_end > clock_timestamp()) then
    raise exception 'Active subscription requires renewal flow' using errcode='22023';
  end if;
  insert into private.plan_orders(organization_id,buyer_id,plan_key,revision)
    values(p_org,auth.uid(),v.plan_key,v.revision) returning id into order_id;
  return jsonb_build_object('order_id',order_id,'plan_key',v.plan_key,'revision',v.revision,
                            'amount_minor',v.amount_minor,'currency',v.currency);
end $$;

-- The provider adapter calls this only after fetching the successful payment.
create function public.settle_plan_order(
  p_order uuid, p_payment text, p_org uuid, p_buyer uuid, p_plan text, p_amount integer, p_currency text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o private.plan_orders%rowtype;
  v private.plan_versions%rowtype;
  receipt private.plan_receipts%rowtype;
  started timestamptz;
  ends timestamptz;
begin
  select * into o from private.plan_orders where id=p_order for update;
  if not found or o.organization_id is distinct from p_org or o.buyer_id is distinct from p_buyer
     or o.plan_key is distinct from p_plan then
    raise exception 'Order mismatch' using errcode='22023';
  end if;
  select * into strict v from private.plan_versions where plan_key=o.plan_key and revision=o.revision;
  if v.amount_minor is distinct from p_amount or v.currency is distinct from p_currency then
    raise exception 'Price mismatch' using errcode='22023';
  end if;
  select * into receipt from private.plan_receipts where order_id=p_order;
  if found then
    if p_payment is distinct from receipt.payment_id then
      raise exception 'Order already paid' using errcode='22023';
    end if;
    return jsonb_build_object('result','duplicate','period_end',receipt.ends_at);
  end if;
  perform 1 from public.organizations where id=p_org for update;
  if exists(select from public.organization_billing where organization_id=p_org
            and subscription_status='active' and current_period_end > clock_timestamp()) then
    return jsonb_build_object('result','needs_review');
  end if;
  started := clock_timestamp();
  ends := started + make_interval(hours => v.period_hours);
  insert into public.billing_events(provider,external_event_id,event_type,applied_org_id,applied_plan_id,applied_until)
    values('yookassa','yookassa:payment:'||p_payment,'payment.succeeded.versioned',p_org,v.plan_key,ends);
  insert into private.plan_receipts(order_id,payment_id,starts_at,ends_at) values(p_order,p_payment,started,ends);
  perform public.apply_billing_subscription(p_org,v.legacy_tier,'yookassa','yookassa:'||p_org,
                                             p_payment,'active',ends,false,v.seats);
  update public.organizations set seats_limit=v.seats where id=p_org and seats_limit<>v.seats;
  return jsonb_build_object('result','applied','period_end',ends);
end $$;

-- Resolve only active, bound periods. Personal access does not imply a spending workspace.
create function private.plan_access(p_actor uuid,p_feature text,p_org uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with candidates as (
    select o.organization_id,o.id,o.plan_key,o.revision,least(b.current_period_end,r.ends_at) until_at,
           ((case when p_org is null then v.personal else v.workspace end)->>p_feature)::integer as units
    from public.organization_members m
    join public.organization_billing b on b.organization_id=m.organization_id
    join private.plan_receipts r on r.payment_id=b.external_subscription_id
    join private.plan_orders o on o.id=r.order_id and o.organization_id=m.organization_id
    join private.plan_versions v on (v.plan_key,v.revision)=(o.plan_key,o.revision)
    where m.user_id=p_actor and (p_org is null or m.organization_id=p_org)
      and b.provider='yookassa' and b.subscription_status='active'
      and r.starts_at<=statement_timestamp() and r.ends_at>statement_timestamp()
      and b.current_period_end>statement_timestamp()
  ), best as (
    select * from candidates where units is not null order by units desc,until_at desc,organization_id limit 1
  )
  select jsonb_build_object('user_id',p_actor,'organization_id',p_org,'feature',p_feature,
    'scope',case when p_org is null then 'personal' else 'workspace' end,
    'allowed',b.id is not null,'limit',coalesce(b.units,0),'expires_at',b.until_at,
    'plan_key',b.plan_key,'revision',b.revision,'order_id',b.id)
  from (values (1)) anchor(n) left join best b on true;
$$;

create function public.get_plan_access(p_feature text,p_org uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.plan_access(auth.uid(),p_feature,p_org) - 'order_id';
$$;

-- Use a verified caller from the server. An operation is scoped to one workspace.
create function public.consume_plan_units(
  p_actor uuid,p_org uuid,p_feature text,p_units integer,p_operation uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  access jsonb;
  prior private.plan_usage%rowtype;
  paid_order uuid;
  consumed bigint;
begin
  if p_org is null or p_actor is null or p_operation is null or nullif(btrim(p_feature),'') is null
     or p_units is null or p_units<1 then
    raise exception 'Invalid consumption request' using errcode='22023';
  end if;
  -- Serialize consumption per subscription, including the first debit of a period.
  perform 1 from public.organization_members where organization_id=p_org and user_id=p_actor for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from public.organization_billing where organization_id=p_org for update;
  access := private.plan_access(p_actor,p_feature,p_org);
  paid_order := (access->>'order_id')::uuid;
  access := access - 'order_id';
  if paid_order is null or (access->>'expires_at')::timestamptz<=clock_timestamp() then
    return access || jsonb_build_object('allowed',false,'result','inactive');
  end if;
  select * into prior from private.plan_usage where organization_id=p_org and operation_id=p_operation;
  if found then
    if (prior.actor_id,prior.feature,prior.units,prior.order_id)
        is distinct from (p_actor,p_feature,p_units,paid_order) then
      raise exception 'Operation mismatch' using errcode='22023';
    end if;
    return access || jsonb_build_object('result','duplicate');
  end if;
  select coalesce(sum(units),0) into consumed from private.plan_usage
    where order_id=paid_order and feature=p_feature;
  if consumed+p_units>(access->>'limit')::integer then
    return access || jsonb_build_object('result','exhausted','remaining',(access->>'limit')::integer-consumed);
  end if;
  insert into private.plan_usage(organization_id,operation_id,order_id,actor_id,feature,units)
    values(p_org,p_operation,paid_order,p_actor,p_feature,p_units);
  return access || jsonb_build_object('result','consumed','remaining',(access->>'limit')::integer-consumed-p_units);
end $$;

revoke all on function private.plan_access(uuid,text,uuid), private.valid_plan_limits(jsonb),
  private.preserve_plan_version() from public,anon,authenticated,service_role;
revoke all on function public.list_plan_versions(), public.open_plan_order(uuid,text,integer),
  public.get_plan_access(text,uuid), public.settle_plan_order(uuid,text,uuid,uuid,text,integer,text),
  public.consume_plan_units(uuid,uuid,text,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function public.list_plan_versions(), public.open_plan_order(uuid,text,integer),
  public.get_plan_access(text,uuid) to authenticated;
grant execute on function public.settle_plan_order(uuid,text,uuid,uuid,text,integer,text),
  public.consume_plan_units(uuid,uuid,text,integer,uuid) to service_role;
