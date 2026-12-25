-- Uses the synthetic workspaces in the enclosing rollback transaction.
set local plpgsql.check_asserts=on;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000004';
set local role authenticated;
do $$
begin
  assert public.list_plan_versions() is null;
  assert public.open_plan_order('20000000-0000-4000-8000-000000000002','pro',null) is null;
  assert not has_function_privilege('authenticated',
    'public.settle_plan_order(uuid,text,uuid,uuid,text,integer,text)','execute');
  assert not has_function_privilege('authenticated',
    'public.consume_plan_units(uuid,uuid,text,integer,uuid)','execute');
  assert not has_function_privilege('anon','public.open_plan_order(uuid,text,integer)','execute');
end $$;
reset role;

insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats,personal,workspace)
values ('studio',1,'Studio',12345,'RUB',360,4,'{"history":24}','{"export":3}');
set local role authenticated;
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  offer jsonb;
begin
  offer:=public.open_plan_order(org,'studio',1);
  assert offer->>'amount_minor'='12345';
  perform set_config('test.order_id',offer->>'order_id',true);
  assert public.get_plan_access('history')->>'allowed'='false';
end $$;
reset role;

insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats,personal,workspace)
values ('studio',2,'Studio',20000,'RUB',720,5,'{"history":48}','{"export":9}');
do $$
begin
  begin
    update private.plan_versions set amount_minor=11 where plan_key='studio' and revision=1;
    raise exception 'Changed historical price';
  exception when sqlstate '55000' then null;
  end;
  assert public.list_plan_versions()#>>'{0,revision}'='2';
  begin
    perform public.open_plan_order('20000000-0000-4000-8000-000000000002','studio',1);
    raise exception 'Stale price accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;

set local role service_role;
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  buyer constant uuid:='10000000-0000-4000-8000-000000000004';
  oid uuid:=current_setting('test.order_id')::uuid;
  first jsonb;
  again jsonb;
begin
  begin
    perform public.settle_plan_order(oid,'sample',org,buyer,'studio',20000,'RUB');
    raise exception 'Repriced existing order';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.settle_plan_order(oid,'sample',org,buyer,'studio',12345,'USD');
    raise exception 'Mismatched currency accepted';
  exception when invalid_parameter_value then null;
  end;
  first:=public.settle_plan_order(oid,'sample',org,buyer,'studio',12345,'RUB');
  again:=public.settle_plan_order(oid,'sample',org,buyer,'studio',12345,'RUB');
  assert first->>'result'='applied' and again->>'result'='duplicate';
  assert first->>'period_end'=again->>'period_end';
end $$;
reset role;
do $$
begin
  assert (select ends_at-starts_at=interval '360 hours' from private.plan_receipts where payment_id='sample');
  assert (select seats_limit=4 from public.organizations where slug='beta');
end $$;

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000003';
set local role authenticated;
do $$
declare r jsonb;
begin
  r:=public.get_plan_access('history');
  assert r->>'allowed'='true' and r->>'limit'='24' and r->>'revision'='1';
  assert r->>'organization_id' is null and not (r ? 'order_id');
  assert public.get_plan_access('export')->>'allowed'='false';
  assert public.get_plan_access('export','20000000-0000-4000-8000-000000000001')->>'allowed'='false';
  assert public.get_plan_access('export','20000000-0000-4000-8000-000000000002')->>'limit'='3';
end $$;

set local role service_role;
do $$
declare
  actor constant uuid:='10000000-0000-4000-8000-000000000003';
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  key uuid:=gen_random_uuid();
begin
  assert public.consume_plan_units(actor,org,'export',2,key)->>'remaining'='1';
  assert public.consume_plan_units(actor,org,'export',2,key)->>'result'='duplicate';
  begin
    perform public.consume_plan_units(actor,org,'export',1,key);
    raise exception 'Different debit reused operation';
  exception when invalid_parameter_value then null;
  end;
  assert public.consume_plan_units(actor,org,'export',2,gen_random_uuid())->>'result'='exhausted';
  assert public.consume_plan_units(actor,org,'export',1,gen_random_uuid())->>'remaining'='0';
  begin
    perform public.consume_plan_units(actor,null,'export',1,key);
    raise exception 'Missing organization';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;

delete from public.organization_members where organization_id='20000000-0000-4000-8000-000000000002'
  and user_id='10000000-0000-4000-8000-000000000003';
do $$
begin
  assert public.get_plan_access('history')->>'allowed'='false';
  assert (select sum(units)=3 from private.plan_usage where order_id=current_setting('test.order_id')::uuid);
  begin
    perform public.consume_plan_units(auth.uid(),'20000000-0000-4000-8000-000000000002','export',1,gen_random_uuid());
    raise exception 'Former member could debit';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000004';
update public.organization_billing set current_period_end=statement_timestamp()
  where organization_id='20000000-0000-4000-8000-000000000002';
do $$
begin
  assert public.get_plan_access('history')->>'allowed'='false';
  assert public.consume_plan_units(auth.uid(),'20000000-0000-4000-8000-000000000002',
    'export',1,gen_random_uuid())->>'result'='inactive';
end $$;
