-- One billing row tracks the end of prepaid coverage. Each receipt owns one
-- independent allowance window. Existing receipts start their own chains.
alter table private.plan_receipts add column chain_id uuid;
update private.plan_receipts set chain_id=order_id;
alter table private.plan_receipts alter column chain_id set not null;
create unique index plan_period_start on private.plan_receipts(chain_id,starts_at);

-- A review is an operational record, never a grant or a provider action.
create table private.billing_reviews (
  kind text not null check (kind in ('change','payment','refund')),
  reference text not null check (length(reference) between 1 and 512),
  organization_id uuid not null references public.organizations on delete restrict,
  payment_id text,
  reason text not null,
  details jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  decision text,
  check ((reviewed_at is null and decision is null)
      or (reviewed_at is not null and nullif(btrim(decision),'') is not null)),
  primary key (kind,reference)
);
alter table private.billing_reviews enable row level security;
revoke all on private.billing_reviews from public,anon,authenticated,service_role;
create index billing_review_open on private.billing_reviews(created_at) where reviewed_at is null;
create index billing_review_payment on private.billing_reviews(payment_id) where payment_id is not null;

create function private.queue_billing_review(
  p_kind text,p_ref text,p_org uuid,p_payment text,p_reason text,p_details jsonb
) returns jsonb language plpgsql set search_path='' as $$
declare
  added boolean;
begin
  insert into private.billing_reviews(kind,reference,organization_id,payment_id,reason,details)
    values(p_kind,p_ref,p_org,p_payment,p_reason,p_details)
    on conflict (kind,reference) do nothing;
  added:=found;
  if not added and not exists (
    select from private.billing_reviews where kind=p_kind and reference=p_ref
    and organization_id=p_org and payment_id is not distinct from p_payment and details=p_details
  ) then raise exception 'Billing review mismatch' using errcode='22023'; end if;
  return jsonb_build_object('result','needs_review','queued',true,'duplicate',not added);
end $$;

-- Only trusted handlers of independently verified events use this entry point.
create function public.record_billing_review(
  p_org uuid,p_payment text,p_reference text,p_kind text,p_minor integer,p_currency text
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_org is null or p_kind is null or p_kind not in ('refund','automatic')
    or nullif(btrim(p_reference),'') is null or length(p_reference)>200
    or nullif(btrim(p_payment),'') is null or length(p_payment)>200
    or p_minor is null or p_minor<=0 or p_currency is distinct from 'RUB'
    or (p_kind='automatic' and p_reference<>p_payment) then
    raise exception 'Invalid billing event' using errcode='22023';
  end if;
  perform 1 from public.organizations where id=p_org for update;
  if not found or exists(select from public.billing_events where provider='yookassa'
    and external_event_id='yookassa:payment:'||p_payment and applied_org_id<>p_org) then
    raise exception 'Payment reference mismatch' using errcode='22023';
  end if;
  return private.queue_billing_review(case when p_kind='refund' then 'refund' else 'payment' end,
    p_reference,p_org,p_payment,p_kind,jsonb_build_object('amount_minor',p_minor,'currency',p_currency));
end $$;

-- Called with the organization locked. A changed revision may also change
-- rights, prices and seats. Only the exact same terms can renew automatically.
create function private.transition_reason(p_org uuid,p_plan text,p_revision integer)
returns text language plpgsql set search_path='' as $$
declare
  b public.organization_billing%rowtype;
  existing private.plan_orders%rowtype;
  receipt_end timestamptz;
begin
  select * into b from public.organization_billing where organization_id=p_org for update;
  if not found then return null; end if;
  if b.subscription_status in ('past_due','unpaid') then return 'billing_hold'; end if;
  if b.current_period_end is null then
    if b.subscription_status='active' then return 'unknown_period'; end if;
    return null;
  end if;
  if b.current_period_end<=clock_timestamp() then return null; end if;
  if b.provider<>'yookassa' or b.subscription_status<>'active' then return 'different_subscription'; end if;
  if b.cancel_at_period_end then return 'stop_scheduled'; end if;
  select o.* into existing from private.plan_orders o join private.plan_receipts r on r.order_id=o.id
    where r.payment_id=b.external_subscription_id and o.organization_id=p_org;
  if found then
    if p_revision is distinct from existing.revision or p_plan<>existing.plan_key then return 'change'; end if;
    select ends_at into receipt_end from private.plan_receipts where order_id=existing.id;
    if receipt_end<>b.current_period_end then return 'period_mismatch'; end if;
  elsif p_revision is not null or not exists(select from public.organizations where id=p_org and plan_id=p_plan)
    then return 'change';
  end if;
  return null;
end $$;

create or replace function public.open_plan_order(p_org uuid,p_plan text,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v private.plan_versions%rowtype;
  order_id uuid;
  reason text;
  previous_payment text;
begin
  if private.is_org_admin(p_org) is not true then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if not exists(select from private.plan_versions) then
    if p_revision is not null or p_plan is null or p_plan not in ('pro','team') then
      raise exception 'Catalog unavailable' using errcode='22023';
    end if;
  else
    select * into v from private.plan_versions where plan_key=p_plan order by revision desc limit 1;
    if not found or not v.enabled or v.revision is distinct from p_revision or v.currency<>'RUB' then
      raise exception 'Offer unavailable or stale' using errcode='22023';
    end if;
  end if;
  perform 1 from public.organizations where id=p_org for update;
  reason:=private.transition_reason(p_org,p_plan,p_revision);
  if reason is not null then
    select external_subscription_id into previous_payment from public.organization_billing where organization_id=p_org;
    return private.queue_billing_review('change',
      concat_ws(':',p_org,p_plan,coalesce(p_revision,0),coalesce(previous_payment,'')),p_org,null,reason,
      jsonb_build_object('plan',p_plan,'revision',p_revision,'current_payment',previous_payment));
  end if;
  if p_revision is null then return null; end if;
  insert into private.plan_orders(organization_id,buyer_id,plan_key,revision)
    values(p_org,auth.uid(),v.plan_key,v.revision) returning id into order_id;
  return jsonb_build_object('order_id',order_id,'plan_key',v.plan_key,'revision',v.revision,
                            'amount_minor',v.amount_minor,'currency',v.currency);
end $$;

create function private.review_payment(p_org uuid,p_payment text,p_plan text,p_revision integer,p_order uuid)
returns jsonb language plpgsql set search_path='' as $$
declare reason text;
begin
  -- A delayed retry must never turn a previously held payment into a grant.
  if exists(select from private.billing_reviews where kind='payment' and reference=p_payment) then
    if not exists(select from private.billing_reviews as q where kind='payment' and reference=p_payment
        and organization_id=p_org and (q.reason='automatic' or details=jsonb_build_object(
        'plan',p_plan,'revision',p_revision,'order',p_order))) then
      raise exception 'Payment review mismatch' using errcode='22023';
    end if;
    return jsonb_build_object('result','needs_review','queued',true,'duplicate',true);
  end if;
  if exists(select from private.billing_reviews where kind='refund' and payment_id=p_payment) then
    reason:='refund_before_payment';
  else
    reason:=private.transition_reason(p_org,p_plan,p_revision);
  end if;
  if reason is null then return null; end if;
  return private.queue_billing_review('payment',p_payment,p_org,p_payment,reason,
    jsonb_build_object('plan',p_plan,'revision',p_revision,'order',p_order));
end $$;

create or replace function public.apply_yookassa_payment_once(
  p_organization_id uuid, p_plan_id text, p_payment_id text
) returns jsonb
language plpgsql security definer
set search_path = ''
set row_security = off
as $$
declare
  v_key text := 'yookassa:payment:' || p_payment_id;
  v_end timestamptz;
  review jsonb;
  v_event public.billing_events%rowtype;
begin
  if p_organization_id is null or p_plan_id is null or p_plan_id not in ('pro','team')
     or nullif(btrim(p_payment_id),'') is null or p_payment_id <> btrim(p_payment_id) then
    raise exception 'Invalid payment parameters' using errcode = '22023';
  end if;

  perform 1 from public.organizations where id=p_organization_id for update;
  if not exists(select from public.billing_events where provider='yookassa' and external_event_id=v_key) then
    review:=private.review_payment(p_organization_id,p_payment_id,p_plan_id,null,null);
    if review is not null then return review; end if;
    select current_period_end into v_end from public.organization_billing
      where organization_id=p_organization_id and subscription_status='active';
    v_end:=greatest(clock_timestamp(),v_end)+interval '720 hours';
  end if;
  insert into public.billing_events (
    provider, external_event_id, event_type, applied_org_id, applied_plan_id, applied_until
  ) values (
    'yookassa', v_key, 'payment.succeeded.plan', p_organization_id, p_plan_id, v_end
  ) on conflict (provider, external_event_id) do nothing;

  if found then
    perform public.apply_billing_subscription(
      p_organization_id, p_plan_id, 'yookassa', 'yookassa:' || p_organization_id,
      p_payment_id, 'active', v_end, false, null
    );
    return jsonb_build_object('result','applied','period_end',v_end);
  end if;

  select * into strict v_event from public.billing_events
    where provider = 'yookassa' and external_event_id = v_key for update;
  if v_event.event_type <> 'payment.succeeded.plan' then
    raise exception 'Unexpected billing event type';
  end if;
  if v_event.applied_org_id is null then
    -- Legacy duplicates can have an invoice even when the subscription failed.
    -- Only reconcile if the authoritative subscription still identifies this payment.
    select b.current_period_end into v_end
      from public.organization_billing b join public.organizations o on o.id = b.organization_id
      where b.organization_id = p_organization_id and b.provider = 'yookassa'
        and b.external_subscription_id = p_payment_id and o.plan_id = p_plan_id
        and b.subscription_status = 'active';
    if not found or v_end is null then
      return private.queue_billing_review('payment',p_payment_id,p_organization_id,p_payment_id,
        'legacy_receipt',jsonb_build_object('plan',p_plan_id,'revision',null,'order',null));
    end if;
    update public.billing_events
      set applied_org_id = p_organization_id, applied_plan_id = p_plan_id, applied_until = v_end
      where provider = 'yookassa' and external_event_id = v_key;
  else
    if v_event.applied_org_id <> p_organization_id
       or v_event.applied_plan_id is distinct from p_plan_id or v_event.applied_until is null then
      raise exception 'Payment receipt mismatch';
    end if;
    v_end := v_event.applied_until;
  end if;
  return jsonb_build_object('result','duplicate','period_end',v_end);
end;
$$;

create or replace function public.settle_plan_order(
  p_order uuid, p_payment text, p_org uuid, p_buyer uuid, p_plan text, p_amount integer, p_currency text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o private.plan_orders%rowtype;
  v private.plan_versions%rowtype;
  receipt private.plan_receipts%rowtype;
  started timestamptz;
  ends timestamptz;
  chain uuid;
  review jsonb;
begin
  if nullif(btrim(p_payment),'') is null or length(p_payment)>200 or p_payment<>btrim(p_payment) then
    raise exception 'Invalid payment' using errcode='22023';
  end if;
  perform 1 from public.organizations where id=p_org for update;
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
      return private.queue_billing_review('payment',p_payment,p_org,p_payment,
        'already_paid',jsonb_build_object('plan',p_plan,'revision',v.revision,'order',p_order));
    end if;
    return jsonb_build_object('result','duplicate','period_end',receipt.ends_at);
  end if;
  review:=private.review_payment(p_org,p_payment,p_plan,v.revision,p_order);
  if review is not null then return review; end if;
  select r.chain_id,r.ends_at into chain,started from public.organization_billing b
    join private.plan_receipts r on r.payment_id=b.external_subscription_id
    where b.organization_id=p_org and b.subscription_status='active'
      and b.current_period_end>clock_timestamp();
  if not found then
    chain:=p_order;
    started:=clock_timestamp();
  end if;
  ends := started + make_interval(hours => v.period_hours);
  insert into public.billing_events(provider,external_event_id,event_type,applied_org_id,applied_plan_id,applied_until)
    values('yookassa','yookassa:payment:'||p_payment,'payment.succeeded.versioned',p_org,v.plan_key,ends);
  insert into private.plan_receipts(order_id,payment_id,starts_at,ends_at,chain_id)
    values(p_order,p_payment,started,ends,chain);
  perform public.apply_billing_subscription(p_org,v.legacy_tier,'yookassa','yookassa:'||p_org,
                                             p_payment,'active',ends,false,v.seats);
  update public.organizations set seats_limit=v.seats where id=p_org and seats_limit<>v.seats;
  return jsonb_build_object('result','applied','period_end',ends);
end $$;

-- Resolve only active, bound periods. Personal access does not imply a spending workspace.
create or replace function private.plan_access(p_actor uuid,p_feature text,p_org uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with candidates as (
    select o.organization_id,o.id,o.plan_key,o.revision,least(b.current_period_end,r.ends_at) until_at,
           ((case when p_org is null then v.personal else v.workspace end)->>p_feature)::integer as units
    from public.organization_members m
    join public.organization_billing b on b.organization_id=m.organization_id
    join private.plan_receipts head on head.payment_id=b.external_subscription_id
    join private.plan_receipts r on r.chain_id=head.chain_id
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

-- This flag stops further manual renewals until the admin resumes.
-- It does not instruct a provider to charge or refund anything.
create function public.set_plan_cancellation(p_org uuid,p_cancel boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ends timestamptz;
begin
  if private.is_org_admin(p_org) is not true then
    raise exception 'forbidden' using errcode='42501';
  end if;
  perform 1 from public.organizations where id=p_org for update;
  update public.organization_billing set cancel_at_period_end=p_cancel,updated_at=clock_timestamp()
    where organization_id=p_org and subscription_status='active' and current_period_end>clock_timestamp()
      and provider='yookassa' and p_cancel is not null
    returning current_period_end into ends;
  if not found then raise exception 'No active period' using errcode='22023'; end if;
  return jsonb_build_object('organization_id',p_org,'cancel_at_period_end',p_cancel,'period_end',ends);
end $$;

-- Optional maintenance of legacy snapshots. Paid feature checks are time-based
-- and never depend on this job having already run.
create function public.expire_paid_subscription(p_org uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.organizations where id=p_org for update;
  update public.organization_billing
    set subscription_status='canceled',cancel_at_period_end=false,updated_at=clock_timestamp()
    where organization_id=p_org and subscription_status='active' and provider='yookassa'
      and current_period_end<=clock_timestamp();
  if not found then return false; end if;
  update public.organizations set plan_id='free',seats_limit=private.seat_limit_for_plan('free')
    where id=p_org;
  return true;
end $$;

revoke all on function private.queue_billing_review(text,text,uuid,text,text,jsonb),
  private.transition_reason(uuid,text,integer),private.review_payment(uuid,text,text,integer,uuid),
  public.record_billing_review(uuid,text,text,text,integer,text),
  public.set_plan_cancellation(uuid,boolean),public.expire_paid_subscription(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.record_billing_review(uuid,text,text,text,integer,text),
  public.expire_paid_subscription(uuid) to service_role;
grant execute on function public.set_plan_cancellation(uuid,boolean) to authenticated;

create or replace function public.get_organization_billing_snapshot(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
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

  if private.is_org_member(p_organization_id) is not true then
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

  -- Read the effective state even before the expiry worker runs.
  if v_billing.provider='yookassa' and v_billing.subscription_status='active'
      and v_billing.current_period_end<=statement_timestamp() then
    v_billing.subscription_status:='canceled';
    v_billing.cancel_at_period_end:=false;
    v_row.plan_id:='free';
    v_row.seats_limit:=private.seat_limit_for_plan('free');
  end if;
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
