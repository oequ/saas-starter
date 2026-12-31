set local plpgsql.check_asserts=on;
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  buyer constant uuid:='10000000-0000-4000-8000-000000000004';
  stranger constant uuid:='10000000-0000-4000-8000-000000000003';
  ord uuid;
  notice uuid;
  job jsonb;
begin
  assert not has_function_privilege('authenticated','public.claim_notice()','execute');
  assert not has_table_privilege('authenticated','private.notices','select');
  perform set_config('request.jwt.claim.sub',buyer::text,true);
  insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats)
    values('personal',1,'Personal',17000,'RUB',720,5);
  ord:=(public.open_plan_order(org,'personal',1)->>'order_id')::uuid;
  perform public.settle_plan_order(ord,'payment-one',org,buyer,'personal',17000,'RUB');
  perform public.settle_plan_order(ord,'payment-one',org,buyer,'personal',17000,'RUB');
  assert jsonb_array_length(public.get_inbox(org)->'items')=1;
  job:=public.claim_notice();
  assert job->>'kind'='payment_confirmed';
  assert public.claim_notice() is null;
  assert public.finish_notice((job->>'token')::uuid,'unknown');
  assert not public.finish_notice((job->>'token')::uuid,'accepted');
  assert public.claim_notice() is null;
  perform public.set_inbox_email(org,false);
  perform private.notify_buyer(org,buyer,'renewal_failed',gen_random_uuid());
  notice:=(public.get_inbox(org,'action')#>>'{items,0,id}')::uuid;
  assert notice is not null;
  perform public.mark_inbox_read(org,notice,true);
  assert public.get_inbox(org,'action')#>>'{items,0,read}'='true';
  assert public.get_inbox(org)->>'actions'='1';
  assert public.claim_notice() is null;
  perform public.mark_inbox_read(org,null,true);
  assert public.get_inbox(org,'unread')->'items'='[]'::jsonb;
  perform public.mark_inbox_read(org,notice,false);
  assert jsonb_array_length(public.get_inbox(org,'unread')->'items')=1;
  for i in 1..31 loop
    perform private.notify_buyer(org,buyer,'payment_confirmed',gen_random_uuid());
  end loop;
  assert jsonb_array_length(public.get_inbox(org)->'items')=30;
  assert public.get_inbox(org)->>'more'='true';
  assert jsonb_array_length(public.get_inbox(org,'all',
    (public.get_inbox(org)#>>'{items,29,id}')::uuid)->'items')=3;
  perform set_config('request.jwt.claim.sub',stranger::text,true);
  assert public.get_inbox(org)->'items'='[]'::jsonb;
  begin
    perform public.mark_inbox_read(org,notice,false);
    raise exception 'Changed another inbox';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000005',true);
  begin
    perform public.get_inbox(org);
    raise exception 'Read another workspace';
  exception when insufficient_privilege then null;
  end;
end $$;
