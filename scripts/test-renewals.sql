set local plpgsql.check_asserts=on;
do $$
declare
  org uuid:='20000000-0000-4000-8000-000000000002';
  t constant timestamptz:='2025-03-01 10:00:00Z';
  due timestamptz;
  i uuid;
  payment uuid:=gen_random_uuid();
  after_payment timestamptz;
begin
  assert not has_schema_privilege('authenticated','simulation','usage');
  assert not has_schema_privilege('service_role','simulation','usage');
  insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats)
    values('personal',1,'Personal',17000,'RUB',720,5);
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000005',true);
  begin
    perform simulation.start_trial(org,'personal',t);
    raise exception 'outsider started a trial';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
  due:=simulation.start_trial(org,'personal',t);
  assert due=t+interval '168 hours';
  assert simulation.access_at(org,due-interval '1 second')='trial';
  assert simulation.access_at(org,due)='free';
  assert simulation.prepare(org,due) is null;
  begin
    perform simulation.start_trial(org,'personal',due);
    raise exception 'trial repeated';
  exception when unique_violation then null; end;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
  begin
    perform simulation.start_trial('20000000-0000-4000-8000-000000000001','personal',t);
    raise exception 'member started a trial';
  exception when insufficient_privilege then null; end;
  begin
    perform simulation.consent(org,true,due);
    raise exception 'admin consented on behalf of the buyer';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
  perform simulation.consent(org,true,due);
  insert into simulation.coupons(plan,revision,amount_off,remaining,expires_at)
    values('personal',1,7000,2,due+interval '3 days');
  insert into simulation.codes select 'FIRST',id from simulation.coupons;
  assert simulation.prepare(org,due-interval '1 second') is null;
  assert simulation.prepare(org,due,'invalid') is null;
  i:=simulation.prepare(org,due,'first');
  assert simulation.prepare(org,due,' FIRST ')=i;
  assert simulation.prepare(org,due) is null;
  assert simulation.prepare(org,due,'invalid') is null;
  assert (select remaining=1 from simulation.coupons);
  assert (select amount_minor=10000 and list_minor=17000 and currency='RUB' from simulation.intents where id=i);
  perform simulation.consent(org,false,due);
  assert simulation.begin_attempt(i,due)='cancelled';
  assert (select remaining=2 from simulation.coupons);
  perform simulation.consent(org,true,due);
  i:=simulation.prepare(org,due,'FIRST');
  assert simulation.begin_attempt(i,due)='send';
  assert simulation.begin_attempt(i,due)='sending';
  begin
    perform simulation.observe(i,due,'paid',payment,17000,'RUB');
    raise exception 'wrong price applied';
  exception when invalid_parameter_value then null; end;
  assert simulation.observe(i,due,'paid',payment,10000,'RUB')='paid';
  assert simulation.observe(i,due,'paid',payment,10000,'RUB')='duplicate';
  after_payment:=due+interval '720 hours';
  perform simulation.consent(org,false,due);
  assert simulation.access_at(org,after_payment-interval '1 second')='paid';
  assert simulation.access_at(org,after_payment)='free';
  assert simulation.prepare(org,after_payment) is null;
  perform simulation.consent(org,true,after_payment);
  assert simulation.prepare(org,after_payment,'FIRST') is null;
  i:=simulation.prepare(org,after_payment);
  assert (select amount_minor=17000 from simulation.intents where id=i);
  assert simulation.begin_attempt(i,after_payment)='send';
  assert simulation.observe(i,after_payment,'unknown')='unknown';
  assert simulation.begin_attempt(i,after_payment+interval '23 hours')='unknown';
  assert simulation.prepare(org,after_payment+interval '25 hours')=i;
  assert simulation.observe(i,after_payment+interval '24 hours','paid',gen_random_uuid(),17000,'RUB')='review';
  assert (select state='review' and attempt.payment is null from simulation.intents attempt where id=i);
  assert simulation.begin_attempt(i,after_payment+interval '25 hours')='review';
  assert simulation.observe(i,after_payment+interval '25 hours','paid',gen_random_uuid(),17000,'RUB')='review';
  assert simulation.access_at(org,after_payment+interval '25 hours')='free';

  org:='20000000-0000-4000-8000-000000000001';
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  due:=simulation.start_trial(org,'personal',t);
  perform simulation.consent(org,true,t);
  i:=simulation.prepare(org,due);
  assert simulation.prepare(org,due,'FIRST') is null;
  assert simulation.prepare(org,due,'INVALID') is null;
  assert simulation.prepare(org,due)=i;
  assert simulation.begin_attempt(i,due)='send';
  -- Run both orderings of the timeout, then roll back to the in-flight attempt.
  begin
    assert simulation.observe(i,due+interval '25 hours','paid',gen_random_uuid(),17000,'RUB')='review';
    assert simulation.access_at(org,due+interval '25 hours')='free';
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null; end;
  begin
    assert simulation.begin_attempt(i,due+interval '24 hours')='review';
    assert simulation.observe(i,due+interval '25 hours','paid',gen_random_uuid(),17000,'RUB')='review';
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null; end;
  assert simulation.observe(i,due,'declined')='declined';
  assert simulation.begin_attempt(i,due)='declined';
  assert simulation.access_at(org,due)='free';
  assert not exists(select from private.plan_receipts);
  assert not exists(select from private.notices);
end $$;
