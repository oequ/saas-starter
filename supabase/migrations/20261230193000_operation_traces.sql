-- A trace reads committed evidence. A review, a receipt and a delivery are independent.
create function private.operation_trace(p_org uuid,p_kind text,p_id uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  payment text;
  order_ref uuid;
  review_ref uuid;
  stage text;
  applied timestamptz;
  order_time timestamptz;
  coverage text:='unconfirmed';
  invoice private.billing_jobs%rowtype;
  mail private.work_queue%rowtype;
  events jsonb;
  next_step text;
begin
  if p_id is null or p_org is null or not exists(select from private.operations_staff
    where actor_id=auth.uid() and organization_id=p_org and billing) then raise insufficient_privilege; end if;
  if p_kind='order' then
    select o.id,r.payment_id into order_ref,payment from private.plan_orders o
      left join private.plan_receipts r on r.order_id=o.id
      where o.id=p_id and o.organization_id=p_org;
  elsif p_kind='payment' then
    select substr(external_event_id,18) into payment from public.billing_events
      where operations_id=p_id and applied_org_id=p_org and provider='yookassa'
        and event_type in ('payment.succeeded.plan','payment.succeeded.versioned');
  elsif p_kind='review' then
    select q.operations_id,q.payment_id into review_ref,payment
      from private.billing_reviews q where q.operations_id=p_id and q.organization_id=p_org;
  else raise invalid_parameter_value;
  end if;
  if not found then raise insufficient_privilege; end if;
  if review_ref is not null then
    select status into strict stage from private.operations_items(p_org,'review',review_ref);
  end if;
  select processed_at into applied from public.billing_events
    where applied_org_id=p_org and provider='yookassa' and external_event_id='yookassa:payment:'||payment
      and event_type in ('payment.succeeded.plan','payment.succeeded.versioned');
  -- Never infer settlement from a shared order reference in a duplicate-payment review.
  if applied is not null then
    select o.id,case
        when r.ends_at<=statement_timestamp() then 'ended'
        when b.subscription_status is distinct from 'active' or b.provider is distinct from 'yookassa'
          or b.current_period_end is distinct from head.ends_at or head.chain_id is distinct from r.chain_id
          or head.order_id is null then 'unconfirmed'
        when r.starts_at>statement_timestamp() then 'scheduled'
        when m.user_id is null then 'membership'
        else 'active' end
      into order_ref,coverage
      from private.plan_receipts r join private.plan_orders o on o.id=r.order_id and o.organization_id=p_org
      left join public.organization_billing b on b.organization_id=o.organization_id
      left join private.plan_receipts head on head.payment_id=b.external_subscription_id
        and exists(select from private.plan_orders h where h.id=head.order_id and h.organization_id=p_org)
      left join public.organization_members m on m.organization_id=o.organization_id and m.user_id=o.buyer_id
      where r.payment_id=payment;
    coverage:=coalesce(coverage,'unconfirmed');
    select * into invoice from private.billing_jobs where organization_id=p_org and kind='invoice' and payment_id=payment;
    select w.* into mail from private.notices n join private.work_queue w on w.kind='notice' and w.target=n.id
      join private.plan_orders o on o.id=n.source_id and o.buyer_id=n.recipient_id and o.organization_id=n.organization_id
      where n.organization_id=p_org and w.organization_id=p_org and n.kind='payment_confirmed' and n.source_id=order_ref;
  end if;
  select created_at into order_time from private.plan_orders where organization_id=p_org and id=order_ref;
  next_step:=case
    when stage='pending_execution' then 'verify_handoff'
    when stage='open' then 'review_case'
    when applied is null and stage='closed' then 'check_decision'
    when applied is null then 'verify_payment'
    when coverage in ('unconfirmed','membership') then 'verify_access'
    when invoice.state='dead' then 'verify_invoice'
    when mail.state='unknown' then 'verify_delivery'
    when mail.state='failed' and mail.attempt<4 then 'mail_only'
    when mail.state in ('failed','dead') then 'verify_worker'
    when invoice.state='ready' or mail.state in ('ready','leased','sending') then 'processing'
    else 'none' end;

  with timeline(at,position,seq,source,action,attempt,actor) as (
    select order_time,1,0::bigint,'order','created',null::integer,null::uuid
    union all select applied,2,0,'payment','applied',null,null
    union all select e.happened_at,3,e.id,'invoice',e.result,e.attempt,null
      from private.billing_job_events e where e.job_id=invoice.id
    union all select e.happened_at,4,e.seq,'mail',e.state,e.attempt,e.actor_id
      from private.work_events e where e.work_id=mail.id
    union all select e.happened_at,5,e.seq,'review',e.action,null,e.actor_id
      from private.operations_events e where e.organization_id=p_org and e.kind='review' and e.target=review_ref
  ), recent as (
    select * from timeline where at is not null order by at desc,position desc,seq desc limit 50
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'at',at,'source',source,'action',action,'attempt',attempt,'actor',actor))
    order by at desc,position desc,seq desc),'[]') into events from recent;
  return jsonb_strip_nulls(jsonb_build_object('schema',1,'request',gen_random_uuid(),'asOf',statement_timestamp(),
    'payment',case when applied is null then 'unconfirmed' else 'applied' end,
    'coverage',coverage,'invoice',coalesce(invoice.state,'unrecorded'),'mail',coalesce(mail.state,'unrecorded'),
    'invoiceDue',case when invoice.state='ready' then invoice.due_at end,
    'mailDue',case when mail.state='ready' then mail.due_at end,'next',next_step,'events',events));
end $$;

-- Details and trace share one database snapshot. Missing references reveal nothing.
create function public.operations_inspect(p_org uuid,p_kind text,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare response jsonb;
begin
  if p_kind is null or p_kind not in ('payment','review') or p_org is null or p_id is null
    then raise invalid_parameter_value; end if;
  response:=public.operations_read(p_kind,'',p_org,p_id);
  if response->>'total'<>'1' then return response; end if;
  return response||jsonb_build_object('trace',private.operation_trace(p_org,p_kind,p_id));
end $$;

create function public.operations_order_trace(p_org uuid,p_order uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.operation_trace(p_org,'order',p_order)
$$;

create function public.operations_health(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from private.operations_staff where organization_id=p_org
    and actor_id=auth.uid() and billing) then raise insufficient_privilege; end if;
  return (with unresolved as (
    select 'mail' as category,changed_at as since_at from private.work_queue
      where organization_id=p_org and kind='notice' and state in ('unknown','failed','dead')
    union all select 'invoice',created_at from private.billing_jobs
      where organization_id=p_org and kind='invoice' and state='dead'
    union all select 'review',r.created_at from private.billing_reviews r
      where r.organization_id=p_org and (r.reviewed_at is null or (
        select action from private.operations_events e
          where e.organization_id=p_org and e.kind='review' and e.target=r.operations_id
          order by seq desc limit 1)='follow_up')
  ) select jsonb_build_object('asOf',statement_timestamp(),'oldestOpenAt',min(since_at),
      'mail',count(*) filter(where category='mail'),'invoice',count(*) filter(where category='invoice'),
      'review',count(*) filter(where category='review'),
      'ordersWithoutReceipt',(select count(*) from private.plan_orders o where o.organization_id=p_org
        and not exists(select from private.plan_receipts r where r.order_id=o.id))
    ) from unresolved);
end $$;

revoke all on function private.operation_trace(uuid,text,uuid),public.operations_inspect(uuid,text,uuid),
  public.operations_order_trace(uuid,uuid),public.operations_health(uuid) from public,anon,authenticated,service_role;
grant execute on function public.operations_inspect(uuid,text,uuid),public.operations_order_trace(uuid,uuid),
  public.operations_health(uuid) to authenticated;
