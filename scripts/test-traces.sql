set local plpgsql.check_asserts=on;
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  other_org constant uuid:='20000000-0000-4000-8000-000000000001';
  buyer constant uuid:='10000000-0000-4000-8000-000000000004';
  staff constant uuid:='10000000-0000-4000-8000-000000000005';
  ord uuid;
  ref uuid;
  duplicate_ref uuid;
  report jsonb;
  initial jsonb;
  held jsonb;
  work jsonb;
  invoice uuid;
  job uuid;
begin
  assert not has_function_privilege('anon','public.operations_inspect(uuid,text,uuid)','execute');
  assert not has_function_privilege('authenticated','private.operation_trace(uuid,text,uuid)','execute');
  insert into private.operations_staff(organization_id,actor_id,billing,triage) values(org,staff,true,true);
  insert into private.operations_staff(organization_id,actor_id) values(org,buyer);
  insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats,workspace)
    values('personal',1,'Personal',17000,'RUB',720,5,'{"export":1}');
  perform set_config('request.jwt.claim.sub',buyer::text,true);
  ord:=(public.open_plan_order(org,'personal',1)->>'order_id')::uuid;
  begin
    perform public.operations_order_trace(org,ord);
    raise exception 'missing billing scope';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',staff::text,true);
  assert public.operations_order_trace(org,ord)->>'next'='verify_payment';
  assert public.operations_health(org)->>'ordersWithoutReceipt'='1';
  begin
    perform public.operations_health(other_org);
    raise exception 'cross-tenant metrics';
  exception when insufficient_privilege then null; end;
  perform public.commit_billing_payment(org,'audit-payment','personal',17000,'RUB',now(),ord,buyer);
  select operations_id into strict ref from public.billing_events where applied_org_id=org;
  initial:=public.operations_inspect(org,'payment',ref)->'trace';
  -- The whole DO block is one statement. Its receipt starts after the statement snapshot.
  assert initial->>'coverage'='scheduled' and initial->>'next'='processing', initial::text;
  update private.plan_receipts set starts_at=statement_timestamp()-interval '1 minute' where order_id=ord;
  assert public.operations_order_trace(org,ord)->>'coverage'='active';
  assert initial->>'request'<>public.operations_order_trace(org,ord)->>'request';
  assert public.operations_inspect(other_org,'payment',ref)->>'total'='0';
  assert not (public.operations_inspect(other_org,'payment',ref) ? 'trace');
  select id into strict invoice from private.billing_jobs where payment_id='audit-payment';
  assert public.finish_billing_invoice(org,'audit-payment');
  -- Stale leases must be visible even when the sole worker has stopped polling.
  begin
    job:=public.reserve_notice();
    update private.work_queue set expires_at=statement_timestamp()-interval '1 minute'
      where token=job;
    assert public.operations_order_trace(org,ord)->>'next'='verify_worker';
    assert public.operations_health(org)->>'mail'='1';
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null; end;
  work:=public.claim_notice();
  assert public.operations_health(org)->>'mail'='0';
  begin
    update private.work_queue set expires_at=statement_timestamp()-interval '1 minute'
      where token=(work->>'token')::uuid;
    report:=public.operations_order_trace(org,ord);
    assert report->>'mail'='unknown' and report->>'next'='verify_delivery';
    assert public.operations_health(org)->>'mail'='1';
    assert (select state='sending' from private.work_queue where token=(work->>'token')::uuid);
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null; end;
  assert public.finish_notice((work->>'token')::uuid,'failed');
  report:=public.operations_inspect(org,'payment',ref)->'trace';
  assert report->>'coverage'='active' and report->>'next'='mail_only';
  assert report->>'invoice'='done' and report->>'mail'='failed';
  assert report::text not like '%example.invalid%' and report::text not like '%audit-payment%';
  assert strpos(report::text,work->>'token')=0;
  assert jsonb_array_length(report->'events')>=6;
  assert public.operations_health(org)->>'mail'='1';
  select id into strict job from private.work_queue where token=(work->>'token')::uuid;
  assert private.retry_work(job,(work->>'token')::uuid,staff,gen_random_uuid());
  work:=public.claim_notice();
  assert public.finish_notice((work->>'token')::uuid,'unknown');
  assert public.operations_order_trace(org,ord)->>'next'='verify_delivery';
  assert private.resolve_work(job,(work->>'token')::uuid,'accepted',staff,gen_random_uuid());
  assert public.operations_order_trace(org,ord)->>'next'='none';
  begin
    perform public.record_billing_review(org,'audit-payment','trace-refund','refund',17000,'RUB');
    select operations_id into strict duplicate_ref from private.billing_reviews where payment_id='audit-payment';
    held:=public.operations_inspect(org,'review',duplicate_ref);
    assert public.operations_inspect(org,'payment',ref)#>>'{trace,next}'='review_case';
    assert public.operations_order_trace(org,ord)->>'next'='review_case';
    perform public.operations_command(org,'review',duplicate_ref,held#>>'{items,0,revision}',
      'follow_up','manual_processing',gen_random_uuid());
    assert public.operations_inspect(org,'payment',ref)#>>'{trace,next}'='verify_handoff';
    assert public.operations_order_trace(org,ord)->>'next'='verify_handoff';
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null;
  end;
  update private.billing_jobs set state='dead' where id=invoice;
  assert public.operations_order_trace(org,ord)->>'next'='verify_invoice';
  update public.organization_billing set subscription_status='past_due' where organization_id=org;
  assert public.operations_inspect(org,'payment',ref)#>>'{trace,next}'='verify_access';
  update public.organization_billing set subscription_status='active' where organization_id=org;

  assert public.settle_plan_order(ord,'second-record',org,buyer,'personal',17000,'RUB')->>'result'='needs_review';
  select operations_id into strict duplicate_ref from private.billing_reviews where payment_id='second-record';
  held:=public.operations_inspect(org,'review',duplicate_ref);
  assert held#>>'{trace,payment}'='unconfirmed' and held#>>'{trace,mail}'='unrecorded';
  perform public.operations_command(org,'review',duplicate_ref,held#>>'{items,0,revision}',
    'follow_up','manual_processing',gen_random_uuid());
  report:=public.operations_inspect(org,'review',duplicate_ref)->'trace';
  assert report->>'next'='verify_handoff' and report#>>'{events,0,action}'='follow_up';
  assert report#>>'{events,0,actor}'=staff::text;
  -- A second payment for the same order has an independent review.
  assert public.operations_order_trace(org,ord)->>'next'='verify_invoice';
  assert public.operations_inspect(org,'payment',ref)#>>'{trace,next}'='verify_invoice';
  assert public.operations_health(org)->>'review'='1', 'unconfirmed handoff still counts';
  assert (select count(*)=1 from private.plan_receipts);
  delete from private.operations_staff where actor_id=staff;
  begin
    perform public.operations_inspect(org,'payment',ref);
    raise exception 'revoked staff still had access';
  exception when insufficient_privilege then null; end;
end $$;
