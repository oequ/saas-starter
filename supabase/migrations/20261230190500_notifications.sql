-- Optional transactional inbox. The receipt and the intent to notify commit together.
create table private.notices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  recipient_id uuid not null,
  source_id uuid not null,
  kind text not null check (kind in ('payment_confirmed','renewal_failed')),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  resolved_at timestamptz,
  unique (kind, source_id, recipient_id)
);
create index notices_feed on private.notices (organization_id, recipient_id, created_at desc, id desc);

create table private.notice_preferences (
  organization_id uuid not null,
  user_id uuid not null,
  email_enabled boolean not null,
  primary key (organization_id, user_id),
  foreign key (organization_id, user_id) references public.organization_members on delete cascade
);
create table private.notice_delivery (
  notice_id uuid primary key references private.notices on delete cascade,
  state text not null default 'pending' check (state in ('pending','sending','accepted','failed','unknown','skipped')),
  template_revision integer not null default 1 check(template_revision>0),
  token uuid unique,
  updated_at timestamptz not null default clock_timestamp()
);
create index notice_waiting on private.notice_delivery(updated_at,notice_id) where state='pending';
alter table private.notices enable row level security;
alter table private.notice_delivery enable row level security;
alter table private.notice_preferences enable row level security;
revoke all on private.notices, private.notice_delivery, private.notice_preferences from public, anon, authenticated, service_role;

create function private.notify_buyer(p_org uuid, p_buyer uuid, p_kind text, p_source uuid)
returns void language plpgsql security definer set search_path='' as $$
declare nid uuid;
begin
  if not exists (select from public.organization_members where organization_id=p_org and user_id=p_buyer) then
    return;
  end if;
  insert into private.notices(organization_id,recipient_id,source_id,kind)
    values(p_org,p_buyer,p_source,p_kind) on conflict do nothing returning id into nid;
  if nid is not null then
    insert into private.notice_delivery(notice_id,state)
      values(nid,case when exists (select from private.notice_preferences
        where organization_id=p_org and user_id=p_buyer and not email_enabled)
        then 'skipped' else 'pending' end);
  end if;
end $$;

create function private.notify_receipt() returns trigger
language plpgsql security definer set search_path='' as $$
declare o private.plan_orders%rowtype;
begin
  select * into strict o from private.plan_orders where id=new.order_id;
  perform private.notify_buyer(o.organization_id,o.buyer_id,'payment_confirmed',o.id);
  return new;
end $$;
create trigger notify_receipt after insert on private.plan_receipts
  for each row execute function private.notify_receipt();

create function public.get_inbox(p_org uuid, p_filter text default 'all', p_before uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  cursor_at timestamptz;
  rows_json jsonb;
begin
  if not exists(select from public.organization_members where organization_id=p_org and user_id=actor)
    then raise insufficient_privilege; end if;
  if p_filter is null or p_filter not in ('all','action','unread') then raise invalid_parameter_value; end if;
  if p_before is not null then
    select created_at into strict cursor_at from private.notices
      where organization_id=p_org and recipient_id=actor and id=p_before;
  end if;
  select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data."createdAt" desc, id desc),'[]'::jsonb)
    into rows_json from (
      select id,kind,created_at as "createdAt", read_at is not null as "read",
        kind='renewal_failed' and resolved_at is null as "actionRequired"
      from private.notices
      where organization_id=p_org and recipient_id=actor
        and (p_before is null or (created_at,id)<(cursor_at,p_before))
        and (p_filter='all' or (p_filter='unread' and read_at is null)
          or (p_filter='action' and kind='renewal_failed' and resolved_at is null))
      order by created_at desc,id desc limit 31
    ) row_data;
  return jsonb_build_object('items',rows_json - 30,'more',jsonb_array_length(rows_json)>30,
    'actions',(select count(*) from private.notices where organization_id=p_org and recipient_id=actor
      and kind='renewal_failed' and resolved_at is null),
    'emailEnabled',coalesce((select email_enabled from private.notice_preferences
      where organization_id=p_org and user_id=actor),true));
end $$;

create function public.mark_inbox_read(p_org uuid,p_id uuid,p_read boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_read is null or (p_id is null and not p_read) then raise invalid_parameter_value; end if;
  if not exists(select from public.organization_members where organization_id=p_org and user_id=auth.uid())
    then raise insufficient_privilege; end if;
  update private.notices set read_at=case when p_read then coalesce(read_at,clock_timestamp()) end
    where recipient_id=auth.uid() and organization_id=p_org and (p_id is null or id=p_id);
  if p_id is not null and not found then raise insufficient_privilege; end if;
end $$;

create function public.set_inbox_email(p_org uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from public.organization_members where organization_id=p_org and user_id=auth.uid())
    then raise insufficient_privilege; end if;
  insert into private.notice_preferences values (p_org,auth.uid(),p_enabled)
    on conflict (organization_id,user_id) do update set email_enabled=excluded.email_enabled;
end $$;

-- A second worker can never pick up an in-flight or indeterminate delivery.
create function public.claim_notice() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  nid uuid;
  job uuid := gen_random_uuid();
  recipient text;
  event_kind text;
  revision integer;
begin
  select notice_id,template_revision into nid,revision from private.notice_delivery where state='pending'
    order by updated_at,notice_id for update skip locked limit 1;
  if not found then return null; end if;
  select u.email,n.kind into recipient,event_kind from private.notices n
    join public.organization_members m on m.organization_id=n.organization_id and m.user_id=n.recipient_id
    join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null
    left join private.notice_preferences p on p.organization_id=n.organization_id and p.user_id=m.user_id
    where n.id=nid and coalesce(p.email_enabled,true) and n.resolved_at is null;
  if nullif(btrim(recipient),'') is null then
    update private.notice_delivery set state='skipped',updated_at=clock_timestamp() where notice_id=nid;
    return jsonb_build_object('skipped',true);
  end if;
  update private.notice_delivery set state='sending',token=job,updated_at=clock_timestamp() where notice_id=nid;
  return jsonb_build_object('id',nid,'revision',revision,'token',job,'recipient',recipient,'kind',event_kind);
end $$;

create function public.finish_notice(p_token uuid,p_result text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_result is null or p_result not in ('accepted','failed','unknown') then raise invalid_parameter_value; end if;
  update private.notice_delivery set state=p_result,updated_at=clock_timestamp()
    where token=p_token and state='sending';
  return found;
end $$;

revoke all on function private.notify_buyer(uuid,uuid,text,uuid), private.notify_receipt(),
  public.get_inbox(uuid,text,uuid), public.mark_inbox_read(uuid,uuid,boolean), public.set_inbox_email(uuid,boolean),
  public.claim_notice(), public.finish_notice(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.get_inbox(uuid,text,uuid), public.mark_inbox_read(uuid,uuid,boolean),
  public.set_inbox_email(uuid,boolean) to authenticated;
grant execute on function public.claim_notice(), public.finish_notice(uuid,text) to service_role;
