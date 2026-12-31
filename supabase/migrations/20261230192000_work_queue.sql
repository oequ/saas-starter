-- Durable queue for external effects. Local transactional invoice jobs stay in billing_jobs.
create table private.work_queue (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  kind text not null check(kind ~ '^[a-z][a-z0-9_]{0,47}$'),
  target uuid not null,
  state text not null default 'ready' check(state in
    ('ready','leased','sending','accepted','failed','unknown','skipped','dead')),
  attempt integer not null default 0 check(attempt between 0 and 4),
  token uuid unique,
  due_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  changed_at timestamptz not null default clock_timestamp(),
  unique(kind,target),
  check ((state in ('leased','sending')) = (expires_at is not null)),
  check (state not in ('leased','sending') or token is not null)
);
create index work_due on private.work_queue(kind,due_at,id) where state='ready';
create index work_expired on private.work_queue(kind,expires_at) where expires_at is not null;

create table private.work_events (
  seq bigint generated always as identity primary key,
  work_id uuid not null references private.work_queue on delete cascade,
  happened_at timestamptz not null default clock_timestamp(),
  attempt integer not null,
  state text not null,
  actor_id uuid,
  evidence_id uuid,
  check((actor_id is null)=(evidence_id is null))
);
create index work_history on private.work_events(work_id,seq);
alter table private.work_queue enable row level security;
alter table private.work_events enable row level security;
revoke all on private.work_queue,private.work_events from public,anon,authenticated,service_role;

create function private.record_work() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into private.work_events(work_id,attempt,state,happened_at)
    values(new.id,new.attempt,new.state,new.changed_at);
  return new;
end $$;
create trigger record_work after insert or update of state on private.work_queue
  for each row execute function private.record_work();

create function private.recover_work(p_kind text,p_limit integer default 20)
returns integer language plpgsql set search_path='' as $$
declare n integer;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise invalid_parameter_value; end if;
  with expired as (
    select id from private.work_queue where kind=p_kind and expires_at<=clock_timestamp()
      order by expires_at,id for update skip locked limit p_limit
  ) update private.work_queue q set
    state=case when state='sending' then 'unknown' when attempt>=4 then 'dead' else 'ready' end,
    token=case when state='sending' then token end,expires_at=null,changed_at=clock_timestamp(),
    due_at=clock_timestamp()+case attempt when 1 then interval '5 seconds'
      when 2 then interval '30 seconds' else interval '5 minutes' end
    from expired e where q.id=e.id;
  get diagnostics n=row_count;
  return n;
end $$;

create function private.reserve_work(p_kind text) returns uuid
language plpgsql set search_path='' as $$
declare lease uuid;
begin
  perform private.recover_work(p_kind);
  update private.work_queue q set token=gen_random_uuid(),attempt=attempt+1,state='leased',
    expires_at=clock_timestamp()+interval '60 seconds',changed_at=clock_timestamp()
    where q.id=(select id from private.work_queue where kind=p_kind and state='ready'
      and due_at<=clock_timestamp() and attempt<4 order by due_at,id for update skip locked limit 1)
    returning token into lease;
  return lease;
end $$;

create function private.start_work(p_kind text,p_token uuid) returns uuid
language plpgsql set search_path='' as $$
declare target_id uuid;
begin
  update private.work_queue set state='sending',expires_at=clock_timestamp()+interval '5 minutes',
    changed_at=clock_timestamp()
    where kind=p_kind and token=p_token and state='leased' and expires_at>clock_timestamp()
    returning target into target_id;
  return target_id;
end $$;

create function private.finish_work(p_kind text,p_token uuid,p_result text) returns boolean
language plpgsql set search_path='' as $$
begin
  if p_result is null or p_result not in ('accepted','failed','unknown') then raise invalid_parameter_value; end if;
  update private.work_queue set state=p_result,expires_at=null,changed_at=clock_timestamp()
    where kind=p_kind and token=p_token and state='sending' and expires_at>clock_timestamp();
  return found;
end $$;

-- Reconciliation is a trusted maintenance operation with evidence. It never schedules a retry.
create function private.resolve_work(p_id uuid,p_token uuid,p_result text,p_actor uuid,p_evidence uuid)
returns boolean language plpgsql set search_path='' as $$
begin
  if p_result is null or p_result not in ('accepted','failed') or p_actor is null or p_evidence is null
    then raise invalid_parameter_value; end if;
  update private.work_queue set state=p_result,changed_at=clock_timestamp()
    where id=p_id and token=p_token and state='unknown';
  if not found then return false; end if;
  insert into private.work_events(work_id,attempt,state,actor_id,evidence_id)
    select id,attempt,'reconciled',p_actor,p_evidence from private.work_queue where id=p_id;
  return true;
end $$;

create function private.retry_work(p_id uuid,p_token uuid,p_actor uuid,p_evidence uuid)
returns boolean language plpgsql set search_path='' as $$
begin
  if p_actor is null or p_evidence is null then raise invalid_parameter_value; end if;
  update private.work_queue set state='ready',token=null,due_at=clock_timestamp(),changed_at=clock_timestamp()
    where id=p_id and token=p_token and state='failed' and attempt<4;
  if not found then return false; end if;
  insert into private.work_events(work_id,attempt,state,actor_id,evidence_id)
    select id,attempt,'retry_requested',p_actor,p_evidence from private.work_queue where id=p_id;
  return true;
end $$;

-- Upgrade pending and in-flight deliveries without replaying an existing attempt.
lock table private.notice_delivery in share row exclusive mode;
insert into private.work_queue(organization_id,kind,target,state,attempt,token,due_at,expires_at,changed_at)
  select n.organization_id,'notice',d.notice_id,case d.state when 'pending' then 'ready' else d.state end,
    case when d.token is null then 0 else 1 end,d.token,d.updated_at,
    case when d.state='sending' then d.updated_at+interval '5 minutes' end,d.updated_at
  from private.notice_delivery d join private.notices n on n.id=d.notice_id;

create function private.queue_notice() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then
    delete from private.work_queue where kind='notice' and target=old.notice_id;
    return old;
  end if;
  insert into private.work_queue(organization_id,kind,target,state)
    select organization_id,'notice',id,case new.state when 'pending' then 'ready' else 'skipped' end
    from private.notices where id=new.notice_id;
  return new;
end $$;
create trigger queue_notice after insert or delete on private.notice_delivery
  for each row execute function private.queue_notice();

create function private.project_notice() returns trigger language plpgsql set search_path='' as $$
begin
  update private.notice_delivery set state=case when new.state in ('ready','leased') then 'pending'
      when new.state='dead' then 'failed' else new.state end,
    token=new.token,updated_at=new.changed_at where notice_id=new.target;
  return new;
end $$;
create trigger project_notice after update of state on private.work_queue
  for each row when (new.kind='notice') execute function private.project_notice();

create function public.reserve_notice() returns uuid language sql security definer set search_path='' as $$
  select private.reserve_work('notice')
$$;

-- Recheck the recipient after preparing the worker, immediately before dispatch.
create function public.dispatch_notice(p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  nid uuid;
  target_email text;
  event_kind text;
  revision integer;
begin
  select target into nid from private.work_queue where kind='notice' and token=p_token
    and state='leased' and expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  select u.email,n.kind,d.template_revision into target_email,event_kind,revision from private.notices n
    join private.notice_delivery d on d.notice_id=n.id
    join public.organization_members m on m.organization_id=n.organization_id and m.user_id=n.recipient_id
    join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null
    left join private.notice_preferences p on p.organization_id=n.organization_id and p.user_id=m.user_id
    where n.id=nid and coalesce(p.email_enabled,true) and n.resolved_at is null;
  if nullif(btrim(target_email),'') is null then
    update private.work_queue set state='skipped',expires_at=null,changed_at=clock_timestamp() where token=p_token;
    return jsonb_build_object('skipped',true);
  end if;
  if private.start_work('notice',p_token) is null then return null; end if;
  return jsonb_build_object('id',nid,'revision',revision,'token',p_token,'recipient',target_email,'kind',event_kind);
end $$;

create or replace function public.claim_notice() returns jsonb
language sql security definer set search_path='' as $$
  select public.dispatch_notice(public.reserve_notice())
$$;
create or replace function public.finish_notice(p_token uuid,p_result text) returns boolean
language sql security definer set search_path='' as $$
  select private.finish_work('notice',p_token,p_result)
$$;
revoke all on function private.record_work(),private.reserve_work(text),private.start_work(text,uuid),
  private.recover_work(text,integer),private.finish_work(text,uuid,text),
  private.resolve_work(uuid,uuid,text,uuid,uuid),private.retry_work(uuid,uuid,uuid,uuid),
  private.queue_notice(),private.project_notice(),public.reserve_notice(),public.dispatch_notice(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.reserve_notice(),public.dispatch_notice(uuid) to service_role;
