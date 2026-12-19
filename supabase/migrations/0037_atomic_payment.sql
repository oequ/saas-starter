-- A receipt and its entitlement commit together. Pre-upgrade events lack a receipt.
alter table public.billing_events
  add column applied_org_id uuid,
  add column applied_plan_id text,
  add column applied_until timestamptz;

create function public.apply_yookassa_payment_once(
  p_organization_id uuid, p_plan_id text, p_payment_id text
) returns jsonb
language plpgsql security definer
set search_path = ''
set row_security = off
as $$
declare
  v_key text := 'yookassa:payment:' || p_payment_id;
  v_end timestamptz := now() + interval '720 hours';
  v_event public.billing_events%rowtype;
begin
  if p_organization_id is null or p_plan_id is null or p_plan_id not in ('pro','team')
     or nullif(btrim(p_payment_id),'') is null or p_payment_id <> btrim(p_payment_id) then
    raise exception 'Invalid payment parameters' using errcode = '22023';
  end if;

  -- Concurrent callers wait on the unique key. A failed winner leaves no marker.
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
      return jsonb_build_object('result','needs_review');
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

revoke all on function public.apply_yookassa_payment_once(uuid,text,text) from public, anon, authenticated;
grant execute on function public.apply_yookassa_payment_once(uuid,text,text) to service_role;
