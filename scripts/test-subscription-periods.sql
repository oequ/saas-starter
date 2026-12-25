-- Single disposable workspace. Time moves only inside this rolled-back fixture.
set local plpgsql.check_asserts=on;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000004';
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  a jsonb;
  b jsonb;
begin
  assert not has_function_privilege('authenticated','public.record_billing_review(uuid,text,text,text,integer,text)','execute');
  assert not has_function_privilege('authenticated','public.expire_paid_subscription(uuid)','execute');
  assert not has_table_privilege('authenticated','private.billing_reviews','select');
  perform public.apply_yookassa_payment_once(org,'pro','first');
  update public.organization_billing set current_period_end=now()+interval '240 hours' where organization_id=org;
  a:=public.apply_yookassa_payment_once(org,'pro','second');
  b:=public.apply_yookassa_payment_once(org,'pro','second');
  assert a->>'result'='applied' and (a->>'period_end')::timestamptz=now()+interval '960 hours';
  assert b->>'result'='duplicate' and b->>'period_end'=a->>'period_end';
  assert public.open_plan_order(org,'team',null)->>'result'='needs_review';
  assert public.open_plan_order(org,'team',null)->>'duplicate'='true';
  assert public.apply_yookassa_payment_once(org,'team','held')->>'result'='needs_review';
  assert (select current_period_end=now()+interval '960 hours' from public.organization_billing where organization_id=org);
  update public.organization_billing set current_period_end=now() where organization_id=org;
  assert public.expire_paid_subscription(org);
  assert not public.expire_paid_subscription(org);
  assert public.apply_yookassa_payment_once(org,'team','held')->>'result'='needs_review';
  assert (select plan_id='free' from public.organizations where id=org);
end $$;

insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats,personal,workspace)
values ('studio',1,'Studio',12345,'RUB',720,4,'{"history":24}','{"export":1}'),
       ('other',1,'Other',54321,'RUB',720,5,'{"history":48}','{"export":2}');
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  first uuid;
begin
  first:=(public.open_plan_order(org,'studio',1)->>'order_id')::uuid;
  perform public.settle_plan_order(first,'one',org,auth.uid(),'studio',12345,'RUB');
  update private.plan_receipts set starts_at=now()-interval '480 hours',ends_at=now()+interval '240 hours'
    where order_id=first;
  update public.organization_billing set current_period_end=now()+interval '240 hours' where organization_id=org;
end $$;

do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  next_id uuid;
  a jsonb;
  b jsonb;
begin
  assert public.consume_plan_units(auth.uid(),org,'export',1,gen_random_uuid())->>'result'='consumed';
  next_id:=(public.open_plan_order(org,'studio',1)->>'order_id')::uuid;
  a:=public.settle_plan_order(next_id,'two',org,auth.uid(),'studio',12345,'RUB');
  b:=public.settle_plan_order(next_id,'two',org,auth.uid(),'studio',12345,'RUB');
  assert public.settle_plan_order(next_id,'two-extra',org,auth.uid(),'studio',12345,'RUB')->>'queued'='true';
  assert a->>'result'='applied' and (a->>'period_end')::timestamptz=now()+interval '960 hours';
  assert b->>'result'='duplicate' and b->>'period_end'=a->>'period_end';
  assert public.consume_plan_units(auth.uid(),org,'export',1,gen_random_uuid())->>'result'='exhausted';
  assert public.open_plan_order(org,'other',1)->>'result'='needs_review';
  assert public.set_plan_cancellation(org,true)->>'cancel_at_period_end'='true';
  assert public.get_plan_access('history')->>'limit'='24';
  assert public.open_plan_order(org,'studio',1)->>'result'='needs_review';
  assert public.set_plan_cancellation(org,false)->>'cancel_at_period_end'='false';
  assert not public.expire_paid_subscription(org);
end $$;
set local role service_role;
do $$
declare org constant uuid:='20000000-0000-4000-8000-000000000002';
begin
  assert public.record_billing_review(org,'one','full','refund',12345,'RUB')->>'result'='needs_review';
  assert public.record_billing_review(org,'one','full','refund',12345,'RUB')->>'duplicate'='true';
  assert public.record_billing_review(org,'two','part','refund',250,'RUB')->>'duplicate'='false';
  assert public.record_billing_review(org,'late','out-of-order','refund',250,'RUB')->>'duplicate'='false';
  assert public.record_billing_review(org,'auto','auto','automatic',12345,'RUB')->>'result'='needs_review';
end $$;
reset role;
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  late uuid;
begin
  late:=(public.open_plan_order(org,'studio',1)->>'order_id')::uuid;
  assert public.settle_plan_order(late,'late',org,auth.uid(),'studio',12345,'RUB')->>'result'='needs_review';
  assert (select count(*)=3 from private.billing_reviews where kind='refund');
  assert (select count(*)=2 from private.plan_receipts);
  assert (select current_period_end=now()+interval '960 hours' from public.organization_billing where organization_id=org);
  assert public.get_plan_access('history')->>'limit'='24';
  update private.plan_receipts set starts_at=starts_at-interval '240 hours',ends_at=ends_at-interval '240 hours';
  update public.organization_billing set current_period_end=now()+interval '720 hours' where organization_id=org;
end $$;
do $$
declare org constant uuid:='20000000-0000-4000-8000-000000000002';
begin
  assert public.consume_plan_units(auth.uid(),org,'export',1,gen_random_uuid())->>'remaining'='0';
  assert (select count(distinct order_id)=2 from private.plan_usage where organization_id=org);
  update public.organization_billing set current_period_end=now() where organization_id=org;
  assert public.get_plan_access('history')->>'allowed'='false';
  assert public.get_organization_billing_snapshot(org)->>'subscription_status'='canceled';
  assert public.get_organization_billing_snapshot(org)->>'plan_id'='free';
  assert public.expire_paid_subscription(org);
end $$;
