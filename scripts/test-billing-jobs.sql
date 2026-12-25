-- Run inside a rollback-only transaction on both installation paths.
do $$
declare
  org uuid:='20000000-0000-4000-8000-000000000002';
  receipt jsonb;
  deadline timestamptz;
  job uuid;
begin
  assert not has_function_privilege('authenticated',
    'public.commit_billing_payment(uuid,text,text,integer,text,timestamptz,uuid,uuid)','EXECUTE');
  assert not has_function_privilege('anon','public.finish_billing_invoice(uuid,text)','EXECUTE');
  assert not has_function_privilege('service_role','private.retry_billing_job(uuid)','EXECUTE');
  assert not has_function_privilege('authenticated','private.run_billing_jobs(integer)','EXECUTE');
  assert not has_table_privilege('authenticated','private.billing_jobs','SELECT');
  assert not has_table_privilege('service_role','private.billing_job_events','SELECT');
  assert has_function_privilege('service_role','public.finish_billing_invoice(uuid,text)','EXECUTE');
  assert not exists(select from private.billing_jobs);
  begin
    perform private.run_billing_jobs(101);
    raise exception 'Expected limit rejection';
  exception when invalid_parameter_value then null;
  end;

  receipt:=public.commit_billing_payment(org,'first','pro',249000,'RUB',null,null,null);
  assert receipt->>'result'='applied';
  deadline:=(receipt->>'period_end')::timestamptz;
  assert (select count(*)=2 from private.billing_jobs where organization_id=org);
  assert not public.finish_billing_invoice('20000000-0000-4000-8000-000000000001','first');
  assert public.finish_billing_invoice(org,'first');
  receipt:=public.commit_billing_payment(org,'first','pro',249000,'RUB',null,null,null);
  assert receipt->>'result'='duplicate' and (receipt->>'period_end')::timestamptz=deadline;
  assert public.finish_billing_invoice(org,'first');
  assert (select count(*)=1 from private.billing_job_events);
  assert (select count(*)=1 from public.organization_invoices where external_invoice_id='first' and amount_paid=249000);
  begin
    perform public.commit_billing_payment(org,'first','pro',1,'RUB',null,null,null);
    raise exception 'Inconsistent retry accepted';
  exception when invalid_parameter_value then null;
  end;
  perform public.record_billing_review(org,'first','return','refund',100,'RUB');
  receipt:=public.commit_billing_payment(org,'different','team',499000,'RUB',null,null,null);
  assert receipt->>'result'='needs_review';
  assert (select count(*)=2 from private.billing_reviews);
  assert (select count(*)=2 from private.billing_jobs);
  assert (select current_period_end=deadline from public.organization_billing where organization_id=org);

  -- Conflicting invoice requires operator action. Do not overwrite or reset on replay.
  insert into public.organization_invoices(organization_id,provider,external_invoice_id,status,invoice_created_at)
    values(org,'yookassa','next','draft',now());
  perform public.commit_billing_payment(org,'next','pro',249000,'RUB',null,null,null);
  assert not public.finish_billing_invoice(org,'next');
  select id into strict job from private.billing_jobs where payment_id='next' and state='dead';
  assert (select error_code='P4101' from private.billing_job_events where job_id=job);
  assert (select status='draft' from public.organization_invoices where external_invoice_id='next');
  assert not public.finish_billing_invoice(org,'next');
  update public.organization_invoices set status='paid',currency='rub',amount_paid=249000,amount_due=249000
    where external_invoice_id='next';
  assert private.retry_billing_job(job);
  assert not private.retry_billing_job(job);
  assert public.finish_billing_invoice(org,'next');
  assert not private.retry_billing_job(job);

  -- Use past instants since the batch cutoff is the start of this statement.
  update public.organization_billing set current_period_end=now()-interval '1 day' where organization_id=org;
  update public.organization_billing set current_period_end=deadline where organization_id=org;
  assert private.run_billing_jobs(1)=1;
  assert exists(select from private.billing_job_events where result='stale');
  assert (select plan_id='pro' from public.organizations where id=org);
  update public.organization_billing set current_period_end=now()-interval '1 hour' where organization_id=org;
  assert private.run_billing_jobs()=1;
  assert (select plan_id='free' from public.organizations where id=org);
  assert private.run_billing_jobs()=0;
end $$;
