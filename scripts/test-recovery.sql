set local plpgsql.check_asserts=on;
do $$
declare
  org constant uuid:='20000000-0000-4000-8000-000000000002';
  buyer constant uuid:='10000000-0000-4000-8000-000000000004';
  old_token uuid;
  lease uuid;
  job uuid;
  sent jsonb;
  proof uuid:=gen_random_uuid();
begin
  assert not has_table_privilege('authenticated','private.work_events','select');
  assert not has_function_privilege('authenticated','public.reserve_notice()','execute');
  assert not has_function_privilege('service_role','private.retry_work(uuid,uuid,uuid,uuid)','execute');
  assert not has_function_privilege('service_role','private.resolve_work(uuid,uuid,text,uuid,uuid)','execute');
  assert has_function_privilege('service_role','public.dispatch_notice(uuid)','execute');
  perform set_config('request.jwt.claim.sub',buyer::text,true);
  perform private.notify_buyer(org,buyer,'payment_confirmed',gen_random_uuid());
  old_token:=public.reserve_notice();
  assert old_token is not null;
  assert public.reserve_notice() is null;
  update private.work_queue set expires_at=now()-interval '1 minute' where token=old_token returning id into job;
  assert public.dispatch_notice(old_token) is null;
  assert private.recover_work('notice')=1;
  assert public.reserve_notice() is null, 'backoff ignored';
  update private.work_queue set due_at=now()-interval '1 second' where id=job;
  lease:=public.reserve_notice();
  assert lease is not null and lease<>old_token;
  assert public.dispatch_notice(old_token) is null;
  sent:=public.dispatch_notice(lease);
  assert sent->>'recipient'='drew@example.invalid';
  assert public.dispatch_notice(lease) is null;
  assert not public.finish_notice(old_token,'accepted');
  assert public.finish_notice(lease,'accepted');
  assert not public.finish_notice(lease,'unknown');
  assert public.claim_notice() is null;
  assert (select array_agg(state order by seq) from private.work_events where work_id=job)
      =array['ready','leased','ready','leased','sending','accepted'];
  assert not private.retry_work(job,lease,buyer,proof);

  -- Crash after dispatch. Recovery must not dispatch again, even after 25 hours.
  perform private.notify_buyer(org,buyer,'renewal_failed',gen_random_uuid());
  sent:=public.claim_notice();
  lease:=(sent->>'token')::uuid;
  update private.work_queue set expires_at=now()-interval '25 hours' where token=lease returning id into job;
  assert public.claim_notice() is null;
  assert (select state='unknown' from private.notice_delivery where token=lease);
  assert not public.finish_notice(lease,'accepted');
  assert not private.retry_work(job,lease,buyer,proof);
  assert not private.resolve_work(job,old_token,'failed',buyer,proof);
  assert private.resolve_work(job,lease,'accepted',buyer,proof);
  assert not private.retry_work(job,lease,buyer,proof);
  assert (select count(*)=1 from private.work_events where evidence_id=proof and state='reconciled');

  -- A positive rejection can be retried by a trusted operator. Re-check opt-out at dispatch.
  perform private.notify_buyer(org,buyer,'payment_confirmed',gen_random_uuid());
  sent:=public.claim_notice();
  lease:=(sent->>'token')::uuid;
  select id into strict job from private.work_queue where token=lease;
  assert public.finish_notice(lease,'failed');
  assert public.reserve_notice() is null;
  assert private.retry_work(job,lease,buyer,gen_random_uuid());
  update private.work_queue set due_at=now() where id=job;
  assert not private.retry_work(job,lease,buyer,gen_random_uuid());
  old_token:=lease;
  lease:=public.reserve_notice();
  assert lease<>old_token;
  perform public.set_inbox_email(org,false);
  assert public.dispatch_notice(lease)->>'skipped'='true';
  assert not public.finish_notice(lease,'accepted');
  assert public.claim_notice() is null;

  -- Another queue uses the same mechanism. An unrelated lease cannot dispatch mail.
  insert into private.work_queue(organization_id,kind,target) values(org,'export',gen_random_uuid()) returning id into job;
  for i in 1..4 loop
    update private.work_queue set due_at=now() where id=job;
    lease:=private.reserve_work('export');
    assert lease is not null;
    assert public.dispatch_notice(lease) is null;
    update private.work_queue set expires_at=now()-interval '1 minute' where id=job;
    assert private.recover_work('export')=1;
  end loop;
  assert private.reserve_work('export') is null;
  assert (select state='dead' and attempt=4 from private.work_queue where id=job);
  assert not exists(select from public.billing_events);
end $$;
