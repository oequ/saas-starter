-- Isolated Postgres fixture. Never use a customer database.
begin;
do $$
declare
  org uuid := gen_random_uuid();
  other_org uuid := gen_random_uuid();
  first_receipt jsonb;
  replay jsonb;
  signature text := 'public.apply_yookassa_payment_once(uuid,text,text)';
begin
  assert not has_function_privilege('authenticated',signature,'EXECUTE');
  assert not has_function_privilege('anon',signature,'EXECUTE');
  assert has_function_privilege('service_role',signature,'EXECUTE');

  -- Force a failure inside apply_billing_subscription, after the event insert.
  begin
    perform public.apply_yookassa_payment_once(org,'pro','test-a');
    raise exception 'expected organization failure';
  exception when sqlstate '22023' then
    assert sqlerrm = 'organization not found';
  end;
  assert not exists (select from public.billing_events where external_event_id='yookassa:payment:test-a');
  insert into public.organizations(id,name,slug) values (org,'atomic payment','atomic-payment');
  first_receipt := public.apply_yookassa_payment_once(org,'pro','test-a');
  assert first_receipt->>'result' = 'applied';
  assert (select plan_id='pro' from public.organizations where id=org);
  assert (select current_period_end=(first_receipt->>'period_end')::timestamptz
    from public.organization_billing where organization_id=org);
  begin
    perform public.apply_yookassa_payment_once(other_org,'pro','test-a');
    raise exception 'unexpected org match';
  exception when raise_exception then
    assert sqlerrm = 'Payment receipt mismatch';
  end;
  begin
    perform public.apply_yookassa_payment_once(org,'team','test-a');
    raise exception 'unexpected plan match';
  exception when raise_exception then
    assert sqlerrm = 'Payment receipt mismatch';
  end;

  assert public.apply_yookassa_payment_once(org,'team','held')->>'result'='needs_review';
  assert (select plan_id='pro' from public.organizations where id=org);
  update public.organization_billing set current_period_end=now() where organization_id=org;
  perform public.apply_yookassa_payment_once(org,'team','test-b');
  replay := public.apply_yookassa_payment_once(org,'pro','test-a');
  assert replay->>'result' = 'duplicate';
  assert replay->>'period_end' = first_receipt->>'period_end';
  assert (select plan_id='team' from public.organizations where id=org);
  assert (select external_subscription_id='test-b' from public.organization_billing where organization_id=org);

  insert into public.billing_events(provider,external_event_id,event_type)
    values ('yookassa','yookassa:payment:legacy','payment.succeeded.plan');
  assert public.apply_yookassa_payment_once(org,'pro','legacy')->>'result' = 'needs_review';
  assert (select plan_id='team' from public.organizations where id=org);
  update public.billing_events set applied_org_id=null,applied_plan_id=null,applied_until=null
    where external_event_id='yookassa:payment:test-b';
  assert public.apply_yookassa_payment_once(org,'team','test-b')->>'result' = 'duplicate';
  assert (select applied_org_id=org from public.billing_events where external_event_id='yookassa:payment:test-b');
end $$;
rollback;
