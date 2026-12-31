-- Run in each isolated installation. The same actors have different scopes.
set local plpgsql.check_asserts=on;
insert into private.operations_staff(organization_id,actor_id,billing,review,request_access,approve_access)
select o.id,u.id,true,true,true,false from public.organizations o cross join auth.users u
where o.slug='beta' and u.email='ellis@example.invalid';
insert into private.operations_staff(organization_id,actor_id,approve_access)
select o.id,u.id,true from public.organizations o cross join auth.users u
where o.slug='beta' and u.email='alex@example.invalid';
insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats,personal)
values ('studio',1,'Studio',12345,'RUB',720,5,'{"history":24}'),
       ('other',1,'Other',54321,'RUB',720,5,'{"history":48}');
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000004';
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  first uuid;
  other_order uuid;
begin
  first:=(public.open_plan_order(org,'studio',1)->>'order_id')::uuid;
  other_order:=(public.open_plan_order(org,'other',1)->>'order_id')::uuid;
  perform public.settle_plan_order(first,'sample-one',org,auth.uid(),'studio',12345,'RUB');
  assert public.settle_plan_order(other_order,'sample-second',org,auth.uid(),'other',54321,'RUB')
    ->>'result'='needs_review';
  perform public.settle_plan_order(first,'sample-extra',org,auth.uid(),'studio',12345,'RUB');
  perform public.record_billing_review(org,'sample-one','sample-refund','refund',12345,'RUB');
  perform public.record_billing_review('20000000-0000-4000-8000-000000000001','hidden','private-refund','refund',999,'RUB');
  assert not has_function_privilege('anon','public.operations_read(text,text,uuid,uuid,text,integer,boolean,text)','execute');
  assert not has_table_privilege('authenticated','private.operations_events','update');
  assert not has_function_privilege('authenticated','private.operations_items(uuid,text,uuid)','execute');
end $$;
-- Effective access changes at the period boundary even before the expiry job runs.
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000005';
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
begin
  update public.organization_billing set current_period_end=statement_timestamp(),
    cancel_at_period_end=true where organization_id=org;
  for pass in 1..2 loop
    assert public.operations_read('subscription')#>>'{items,0,status}'='canceled';
    assert public.operations_read('subscription')#>>'{items,0,facts,stops_at_end}'='false';
    assert public.operations_read('organization')#>>'{items,0,facts,seats}'=private.seat_limit_for_plan('free')::text;
    assert not exists (select from jsonb_array_elements(public.operations_read()->'items') i
      where i->>'kind'<>'payment' and i#>>'{facts,plan}' is distinct from 'free');
    assert public.operations_read('payment')#>>'{items,0,facts,plan}'='studio';
    if pass=1 then assert public.expire_paid_subscription(org); end if;
  end loop;
  raise sqlstate 'PT001';
exception when sqlstate 'PT001' then null;
end $$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000004';
set local role authenticated;
do $$
begin
  perform public.operations_read();
  raise exception 'An owner cannot act as staff';
exception when insufficient_privilege then null;
end $$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000005';
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  r jsonb:=public.operations_read();
  q jsonb;
  item uuid;
  receipt jsonb;
  req uuid:=gen_random_uuid();
begin
  assert r->'counts'='{"organization":1,"user":2,"subscription":1,"payment":1,"review":3}'::jsonb, r::text;
  assert r::text not like '%hidden%' and r::text not like '%alpha%' and r::text not like '%details%';
  assert public.operations_read('all','hidden')->>'total'='0';
  assert public.operations_read('all','alpha')->>'total'='0';
  assert public.operations_read('payment','sample-one')#>>'{items,0,facts,amount_minor}'='12345';
  assert not exists (select from jsonb_array_elements(r->'items') i
    where i#>>'{facts,plan}' is distinct from 'studio'), 'Show the recorded plan, not its compatibility tier';
  assert public.operations_read('user','',org,'10000000-0000-4000-8000-000000000003',null,0,false,'history')
    #>>'{personal_access,source}'='Beta';
  q:=public.operations_read('review','sample-extra')#>'{items,0}';
  assert q#>>'{facts,allocation}'='not_applied' and q#>>'{facts,order_id}'=q#>>'{facts,current_order}';
  assert public.operations_read('all',q#>>'{facts,order_id}')->>'total'='4';
  q:=public.operations_read('review','sample-second')#>'{items,0}';
  assert q#>>'{facts,allocation}'='not_applied' and q#>>'{facts,requested_plan}'='other';
  assert q#>>'{facts,current_payment}'='sample-one' and q#>>'{facts,amount_minor}'='54321';
  assert q#>>'{facts,order_id}'<>q#>>'{facts,current_order}';
  assert public.operations_read('review',q#>>'{facts,order_id}')#>>'{items,0,id}'=q->>'id';
  assert exists(select from jsonb_array_elements(public.operations_read('review',q#>>'{facts,current_order}')->'items') i
    where i->>'id'=q->>'id');
  q:=public.operations_read('review','sample-extra')#>'{items,0}';
  item:=(q->>'id')::uuid;
  receipt:=public.operations_command(org,'review',item,q->>'revision','follow_up','manual_processing',req);
  assert receipt->>'result'='recorded';
  assert public.operations_command(org,'review',item,q->>'revision','follow_up','manual_processing',req)->>'result'='replayed';
  assert public.operations_command(org,'review',item,q->>'revision','resolve','no_further_action',gen_random_uuid())->>'result'='conflict';
  begin
    perform public.operations_command(org,'review',item,q->>'revision','resolve','no_further_action',req);
    raise exception 'request reuse';
  exception when invalid_parameter_value then null; end;
  r:=public.operations_read('review','',org,item);
  assert r#>>'{items,0,status}'='pending_execution' and jsonb_array_length(r->'history')=1;
  perform public.operations_command(org,'review',item,r#>>'{items,0,revision}','acknowledge','external_check',gen_random_uuid());
  assert public.operations_read('review','',org,item)#>>'{items,0,status}'='closed';
  assert public.operations_read('payment')->>'total'='1';
  assert public.operations_read('user','drew')#>'{items,0,actions}'='[]';
  assert public.operations_read('user','casey')#>'{items,0,actions}'='[]';
end $$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
do $$
begin
  assert public.operations_read('review')->>'total'='0';
  assert public.operations_read('payment')->>'total'='0';
  perform public.operations_command('20000000-0000-4000-8000-000000000002','review',gen_random_uuid(),
    '0','resolve','no_further_action',gen_random_uuid());
  raise exception 'support cannot close cases';
exception when insufficient_privilege then null;
end $$;
reset role;
-- A dispatcher can route a review, but cannot resolve or attest it.
update private.operations_staff set review=false,triage=true where request_access;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000005';
set local role authenticated;
do $$
declare
  item jsonb:=public.operations_read('review','',null,null,'open')#>'{items,0}';
begin
  assert item->'actions'='["follow_up"]'::jsonb;
  assert public.operations_read('user','', '20000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000003',null,0,false,'history')->>'total'='0';
  begin
    perform public.operations_command((item->>'org')::uuid,'review',(item->>'id')::uuid,
      item->>'revision','resolve','no_further_action',gen_random_uuid());
    raise exception 'triage cannot resolve';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update public.organization_members set role='member' where user_id='10000000-0000-4000-8000-000000000003'
 and organization_id='20000000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  target constant uuid:='10000000-0000-4000-8000-000000000003';
  requester constant text:='10000000-0000-4000-8000-000000000005';
  approver constant text:='10000000-0000-4000-8000-000000000001';
  cmd text;
  row_data jsonb;
begin
  foreach cmd in array array['request_suspend','request_restore'] loop
    perform set_config('request.jwt.claim.sub',requester,true);
    row_data:=public.operations_read('user','',org,target)#>'{items,0}';
    perform public.operations_command(org,'user',target,row_data->>'revision',cmd,
       case when cmd='request_suspend' then 'security_review' else 'access_verified' end,gen_random_uuid());
    row_data:=public.operations_read('user','',org,target)#>'{items,0}';
    assert row_data->>'status'='pending_approval';
    begin
      perform public.operations_command(org,'user',target,row_data->>'revision','approve','verified',gen_random_uuid());
      raise exception 'self approval';
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',approver,true);
    assert public.operations_command(org,'user',target,row_data->>'revision','approve','verified',gen_random_uuid())
      ->>'result'='conflict', 'Cannot transfer another assignment snapshot';
    row_data:=public.operations_read('user','',org,target)#>'{items,0}';
    assert public.operations_command(org,'user',target,row_data->>'revision','approve','verified',gen_random_uuid())
      ->>'result'='recorded', 'Approval must use a fresh snapshot';
    perform set_config('request.jwt.claim.sub',target::text,true);
    assert exists(select from public.organizations where slug='alpha');
    assert exists(select from public.organizations where slug='beta')=(cmd='request_restore');
    if cmd='request_suspend' then
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
      begin
        insert into public.organization_members(organization_id,user_id,role) values(org,target,'member');
        raise exception 're-entry while restricted';
      exception when insufficient_privilege then null; end;
    end if;
  end loop;
end $$;
reset role;
insert into public.organization_projects(id,organization_id,name,slug,created_by)
values ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002',
  'Example','example','10000000-0000-4000-8000-000000000004');
insert into public.project_members(project_id,user_id,role)
values ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','viewer');
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000005';
do $$
begin
  assert public.operations_read('user','casey')#>'{items,0,actions}'='[]';
  for i in 1..26 loop
    perform public.record_billing_review('20000000-0000-4000-8000-000000000002',
      'example-'||i,'example-'||i,'refund',12345,'RUB');
  end loop;
  assert public.operations_read('review','example-')->>'next_offset'='25';
  assert jsonb_array_length(public.operations_read('review','example-',null,null,null,25)->'items')=1;
  assert (select count(*)=6 from private.operations_events);
  assert (select count(*)=1 from private.plan_receipts);
  assert not exists(select from private.operations_holds);
end $$;
