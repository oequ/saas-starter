-- Optional back office. Only a trusted administrator provisions staff.
create table private.operations_staff (
  organization_id uuid references public.organizations on delete cascade,
  actor_id uuid references auth.users on delete cascade,
  billing boolean not null default false,
  triage boolean not null default false check (not triage or billing),
  review boolean not null default false check (not review or billing),
  request_access boolean not null default false,
  approve_access boolean not null default false,
  grant_id uuid not null default gen_random_uuid(),
  primary key (actor_id,organization_id),
  check (not (request_access and approve_access))
);
create table private.operations_holds (
  organization_id uuid references public.organizations on delete cascade,
  user_id uuid references auth.users on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id,user_id)
);
create table private.operations_events (
  seq bigint generated always as identity primary key,
  event_id uuid not null default gen_random_uuid() unique,
  organization_id uuid not null references public.organizations on delete restrict,
  kind text not null,
  target uuid not null,
  actor_id uuid not null,
  request_id uuid not null,
  revision text not null,
  source_version text not null,
  action text not null,
  reason text not null,
  happened_at timestamptz not null default clock_timestamp(),
  unique (actor_id,request_id)
);
create index operations_history on private.operations_events(organization_id,kind,target,seq desc);
alter table private.operations_staff enable row level security;
alter table private.operations_holds enable row level security;
alter table private.operations_events enable row level security;
revoke all on private.operations_staff,private.operations_holds,private.operations_events
  from public,anon,authenticated,service_role;

-- Keep references opaque. A provider ID is not a suitable URL or object key.
alter table private.billing_reviews add column operations_id uuid not null default gen_random_uuid() unique;
alter table public.billing_events add column operations_id uuid not null default gen_random_uuid() unique;

-- Serialize re-entry and new project memberships with suspension. Suspending
-- someone with existing project rights requires a separate project review.
create function private.check_operations_hold() returns trigger
language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
  if tg_table_name='project_members' then
    select organization_id into org from public.organization_projects where id=new.project_id;
  else
    org:=new.organization_id;
  end if;
  perform 1 from public.organizations where id=org for update;
  if exists(select from private.operations_holds where organization_id=org and user_id=new.user_id)
    then raise exception 'Membership restricted' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function private.check_operations_hold() from public,anon,authenticated,service_role;
create trigger operations_membership before insert or update of user_id,organization_id
on public.organization_members for each row execute function private.check_operations_hold();
create trigger operations_project before insert or update of user_id,project_id
on public.project_members for each row execute function private.check_operations_hold();

-- The same projection controls discovery, direct lookups and command eligibility.
create function private.operations_items(p_org uuid,p_kind text,p_id uuid)
returns table (org uuid, organization text, kind text, id uuid, label text,
  status text, happened_at timestamptz, facts jsonb, source_version text,
  revision text, actions text[])
language sql stable set search_path='' as $$
with scope as materialized (
  -- The compatibility tier can be free even when the recorded order is paid.
  select s.*,o.name,o.slug,coalesce(po.plan_key,o.plan_id) as plan_id,o.created_at,o.seats_limit
  from private.operations_staff s join public.organizations o on o.id=s.organization_id
  left join public.organization_billing b on b.organization_id=o.id and b.provider='yookassa'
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
  select s.organization_id,'subscription',s.organization_id,s.name,b.subscription_status,b.updated_at,
    jsonb_build_object('plan',s.plan_id,'provider',b.provider,'ends_at',b.current_period_end,
      'stops_at_end',b.cancel_at_period_end,'payment',case when b.provider='yookassa' then b.external_subscription_id end),''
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

create function public.operations_read(
  p_kind text default 'all',p_query text default '',p_org uuid default null,p_id uuid default null,
  p_status text default null,p_offset int default 0,p_oldest boolean default false,p_feature text default null
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb;
  access_info jsonb;
  needle text:=lower(btrim(p_query));
begin
  if not exists(select from private.operations_staff where actor_id=auth.uid()) then
    raise exception 'Operations unavailable' using errcode='42501';
  end if;
  if p_kind is null or p_kind not in ('all','organization','user','payment','subscription','review')
    or p_offset is null or p_offset<0 or p_oldest is null or needle is null or length(needle)>200
    or (p_id is not null and (p_org is null or p_kind='all'))
    or (p_feature is not null and (p_kind<>'user' or p_id is null or p_feature!~'^[a-z][a-z0-9_-]{0,63}$'))
    then raise exception 'Invalid selection' using errcode='22023'; end if;

  with matches as materialized (
    select * from private.operations_items(p_org,p_kind,p_id) i
    where (p_status is null or i.status=p_status) and
      (needle='' or strpos(lower(concat_ws(' ',i.organization,i.label,i.id,i.org,i.facts->>'slug',
        i.facts->>'payment',i.facts->>'current_payment',i.facts->>'order_id',i.facts->>'current_order',
        i.facts->>'plan',i.facts->>'reason')),needle)>0)
  ), page as (
    select * from matches order by case when p_oldest then happened_at end asc,
      happened_at desc,kind,org,id limit 25 offset p_offset
  )
  select jsonb_build_object('schema',1,'as_of',statement_timestamp(),'total',(select count(*) from matches),
    'counts',coalesce((select jsonb_object_agg(kind,n) from (select kind,count(*) n from matches group by kind) g),'{}'),
    'next_offset',case when (select count(*) from matches)>p_offset+25 then p_offset+25 end,
    'items',coalesce((select jsonb_agg(to_jsonb(p)-'source_version') from page p),'[]')) into result;

  if p_id is not null and result->>'total'='1' then
    result:=result||jsonb_build_object('history',coalesce((select jsonb_agg(
      jsonb_build_object('event',event_id,'at',happened_at,'action',action,'reason',reason,'actor',actor_id)
      order by seq desc) from private.operations_events where (organization_id,kind,target)=(p_org,p_kind,p_id)),'[]'));
    if p_feature is not null then
      access_info:=private.plan_access(p_id,p_feature,null);
      -- Only attribute a personal allowance when its source is visible.
      select access_info||jsonb_build_object('source',o.name,'source_id',o.id) into access_info
        from private.plan_orders po join public.organizations o on o.id=po.organization_id
        join private.operations_staff s on s.organization_id=o.id and s.actor_id=auth.uid()
        where po.id=(access_info->>'order_id')::uuid;
      result:=result||jsonb_build_object('personal_access',coalesce(access_info,
        jsonb_build_object('feature',p_feature,'source',null)));
    end if;
  end if;
  return result;
end $$;

-- A command changes either a review record or one membership. No remote effects.
create function public.operations_command(
  p_org uuid,p_kind text,p_id uuid,p_revision text,p_action text,p_reason text,p_request uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  staff private.operations_staff%rowtype;
  prev private.operations_events%rowtype;
  item record;
  receipt_id uuid;
begin
  select * into staff from private.operations_staff where actor_id=actor and organization_id=p_org for share;
  if not found or p_kind is null or p_kind not in ('review','user')
    or (p_kind='review' and not (staff.review or staff.triage))
    or (p_kind='user' and not (staff.approve_access or staff.request_access))
    then raise exception 'Operations unavailable' using errcode='42501'; end if;
  if p_id is null or p_request is null or p_action is null or p_revision is null or p_reason is null or
     (case p_action
       when 'request_suspend' then p_reason in ('security_review','service_request')
       when 'request_restore' then p_reason='access_verified'
       when 'approve' then p_reason='verified'
       when 'reject' then p_reason='insufficient_evidence'
       when 'resolve' then p_reason='no_further_action'
       when 'follow_up' then p_reason='manual_processing'
       when 'acknowledge' then p_reason='external_check'
       else false end) is not true
    then raise exception 'Invalid command' using errcode='22023'; end if;
  perform 1 from public.organizations where id=p_org for update;
  select * into prev from private.operations_events where actor_id=actor and request_id=p_request;
  if found then
    if (prev.organization_id,prev.kind,prev.target,prev.revision,prev.action,prev.reason)
       is distinct from (p_org,p_kind,p_id,p_revision,p_action,p_reason)
      then raise exception 'Request mismatch' using errcode='22023'; end if;
    return jsonb_build_object('result','replayed','event',prev.event_id,'request',p_request,'action',p_action);
  end if;

  if p_kind='user' then
    perform 1 from public.organization_members where (organization_id,user_id)=(p_org,p_id) for update;
  else
    perform 1 from private.billing_reviews where organization_id=p_org and operations_id=p_id for update;
    perform 1 from public.organization_billing where organization_id=p_org for update;
  end if;
  select * into item from private.operations_items(p_org,p_kind,p_id);
  if not found then raise exception 'Operations unavailable' using errcode='42501'; end if;
  if p_revision<>item.revision then return jsonb_build_object('result','conflict','request',p_request); end if;
  if not p_action=any(item.actions) then raise exception 'Operation not allowed' using errcode='42501'; end if;

  if p_action='approve' then
    if item.facts->>'last_action'='request_suspend' then
      delete from public.organization_members where organization_id=p_org and user_id=p_id and role='member';
      if not found then raise exception 'Membership changed' using errcode='40001'; end if;
      insert into private.operations_holds(organization_id,user_id) values(p_org,p_id);
    else
      delete from private.operations_holds where organization_id=p_org and user_id=p_id;
      if not found then raise exception 'Membership changed' using errcode='40001'; end if;
      -- Normal capacity and billing checks still apply. Failure rolls back the release.
      insert into public.organization_members(organization_id,user_id,role) values(p_org,p_id,'member');
    end if;
  elsif p_action in ('follow_up','resolve') then
    update private.billing_reviews set reviewed_at=clock_timestamp(),decision=p_reason
      where organization_id=p_org and operations_id=p_id and reviewed_at is null;
    if not found then raise exception 'Review changed' using errcode='40001'; end if;
  end if;
  insert into private.operations_events(organization_id,kind,target,actor_id,request_id,revision,source_version,action,reason)
    values(p_org,p_kind,p_id,actor,p_request,p_revision,item.source_version,p_action,p_reason) returning event_id into receipt_id;
  return jsonb_build_object('result','recorded','event',receipt_id,'request',p_request,'action',p_action);
end $$;

revoke all on function public.operations_read(text,text,uuid,uuid,text,int,boolean,text),
  public.operations_command(uuid,text,uuid,text,text,text,uuid) from public,anon,service_role;
grant execute on function public.operations_read(text,text,uuid,uuid,text,int,boolean,text),
  public.operations_command(uuid,text,uuid,text,text,text,uuid) to authenticated;
