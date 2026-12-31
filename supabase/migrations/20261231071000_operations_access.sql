create or replace function private.operations_items(p_org uuid,p_kind text,p_id uuid)
returns table (org uuid, organization text, kind text, id uuid, label text,
  status text, happened_at timestamptz, facts jsonb, source_version text,
  revision text, actions text[])
language sql stable set search_path='' as $$
with scope as materialized (
  -- Match the effective subscription before the expiry worker catches up.
  -- Historical payments below retain the plan recorded at settlement.
  select s.*,o.name,o.slug,o.created_at,period.expired,
    case when period.expired or b.subscription_status='canceled' then 'free'
      when b.subscription_status='active' and b.current_period_end>statement_timestamp()
        then coalesce(po.plan_key,o.plan_id)
      else o.plan_id end as plan_id,
    case when period.expired or b.subscription_status='canceled'
      then private.seat_limit_for_plan('free') else o.seats_limit end as seats_limit
  from private.operations_staff s join public.organizations o on o.id=s.organization_id
  left join public.organization_billing b on b.organization_id=o.id and b.provider='yookassa'
  cross join lateral (select coalesce(b.subscription_status='active'
    and b.current_period_end<=statement_timestamp(),false) as expired) period
  left join private.plan_receipts receipt on receipt.payment_id=b.external_subscription_id
  left join private.plan_orders po on po.id=receipt.order_id and po.organization_id=o.id
  where actor_id=auth.uid() and (p_org is null or s.organization_id=p_org)
), members as (
  select m.organization_id,m.user_id,m.role,m.created_at,m.xmin::text ver
  from public.organization_members m
  union all
  select h.organization_id,h.user_id,'restricted',h.created_at,h.xmin::text
  from private.operations_holds h
), objects as (
  select s.organization_id org,'organization' kind,s.organization_id id,s.name label,
    'active' status,s.created_at happened_at,jsonb_build_object('slug',s.slug,'plan',s.plan_id,
    'seats',s.seats_limit,'members',(select count(*) from public.organization_members m
      where m.organization_id=s.organization_id)) facts,'' ver
  from scope s
  union all
  select s.organization_id,'user',m.user_id,coalesce(u.email,m.user_id::text),
    m.role,m.created_at,jsonb_build_object('plan',s.plan_id,'member_role',m.role),m.role||':'||m.ver
  from scope s join members m using (organization_id) join auth.users u on u.id=m.user_id
  union all
  select s.organization_id,'subscription',s.organization_id,s.name,
    case when s.expired then 'canceled' else b.subscription_status end,b.updated_at,
    jsonb_build_object('plan',s.plan_id,'provider',b.provider,'ends_at',b.current_period_end,
      'stops_at_end',b.cancel_at_period_end and not s.expired,'payment',case when b.provider='yookassa' then b.external_subscription_id end),''
  from scope s join public.organization_billing b using(organization_id) where s.billing
  union all
  select s.organization_id,'payment',e.operations_id,substr(e.external_event_id,18),'applied',e.processed_at,
    jsonb_build_object('plan',e.applied_plan_id,'provider',e.provider,'ends_at',e.applied_until,
      'order_id',r.order_id,'starts_at',r.starts_at,'amount_minor',coalesce(j.amount_minor,v.amount_minor),
      'currency',coalesce(v.currency,case when j.amount_minor is not null then 'RUB' end)), ''
  from scope s join public.billing_events e on e.applied_org_id=s.organization_id
  left join private.plan_receipts r on 'yookassa:payment:'||r.payment_id=e.external_event_id
  left join private.plan_orders po on po.id=r.order_id and po.organization_id=s.organization_id
  left join private.plan_versions v on (v.plan_key,v.revision)=(po.plan_key,po.revision)
  left join private.billing_jobs j on j.organization_id=s.organization_id and j.kind='invoice'
    and 'yookassa:payment:'||j.payment_id=e.external_event_id
  where s.billing and e.provider='yookassa' and e.event_type in ('payment.succeeded.plan','payment.succeeded.versioned')
  union all
  select s.organization_id,'review',q.operations_id,q.kind,
    case when q.reviewed_at is null then 'open' else 'closed' end,q.created_at,
    jsonb_build_object('reason',q.reason,'payment',q.payment_id,'order_id',q.details->>'order',
      'requested_plan',q.details->>'plan','plan',s.plan_id,'amount_minor',coalesce((q.details->>'amount_minor')::int,v.amount_minor),
      'currency',coalesce(q.details->>'currency',v.currency),'ends_at',b.current_period_end,
      'current_payment',case when b.provider='yookassa' then b.external_subscription_id end,
      'current_order',head.order_id,'reviewed_at',q.reviewed_at,
      'allocation',case when q.kind='payment' and not exists(
         select from public.billing_events a where a.applied_org_id=s.organization_id
           and a.provider='yookassa' and a.external_event_id='yookassa:payment:'||q.payment_id
      ) then 'not_applied' else 'check_record' end),
    concat_ws(':',q.xmin::text,b.xmin::text,s.plan_id)
  from scope s join private.billing_reviews q using(organization_id)
  left join public.organization_billing b using(organization_id)
  left join private.plan_receipts head on head.payment_id=b.external_subscription_id and b.provider='yookassa'
    and exists(select from private.plan_orders po where po.id=head.order_id and po.organization_id=s.organization_id)
  left join private.plan_orders ord on ord.organization_id=s.organization_id and ord.id::text=q.details->>'order'
  left join private.plan_versions v on (v.plan_key,v.revision)=(ord.plan_key,ord.revision)
  where s.billing
), records as (
  select x.*,s.name,s.review,s.triage,s.grant_id,s.request_access,s.approve_access,
    ev.event_id,ev.action,ev.actor_id as previous_actor,ev.reason as previous_reason,
    case
      when x.kind='review' and x.status='closed' and ev.action='follow_up' then 'pending_execution'
      when x.kind='user' and ev.source_version=x.ver and ev.action in ('request_suspend','request_restore')
        then 'pending_approval'
      else x.status end as stage,
    x.kind='user' and x.status in ('member','restricted') and x.id<>auth.uid()
      and not exists(select from private.operations_staff staff where staff.organization_id=x.org and staff.actor_id=x.id)
      and not exists(select from public.project_members pm join public.organization_projects p on p.id=pm.project_id
        where pm.user_id=x.id and p.organization_id=x.org) as eligible
  from objects x join scope s on s.organization_id=x.org
  left join lateral (select * from private.operations_events a where
    (a.organization_id,a.kind,a.target)=(x.org,x.kind,x.id) order by a.seq desc limit 1) ev on true
  where (p_kind='all' or x.kind=p_kind) and (p_id is null or x.id=p_id)
)
select org,name,kind,id,label,stage,happened_at,
  jsonb_strip_nulls(facts||jsonb_build_object('last_action',action,'last_reason',previous_reason)),
  ver,concat_ws(':',grant_id,org,kind,id,ver,event_id),
  case
    when kind='review' and review and stage='open' then array['resolve','follow_up']
    when kind='review' and triage and stage='open' then array['follow_up']
    when kind='review' and review and stage='pending_execution' then array['acknowledge']
    when eligible and stage='pending_approval' and approve_access and previous_actor<>auth.uid() then array['approve','reject']
    when eligible and stage<>'pending_approval' and request_access then
      array[case when status='restricted' then 'request_restore' else 'request_suspend' end]
    else array[]::text[] end
from records
$$;
revoke all on function private.operations_items(uuid,text,uuid) from public,anon,authenticated,service_role;
