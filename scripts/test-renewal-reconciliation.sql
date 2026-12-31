-- Only load inside the disposable subscription test transaction.
-- Consume a simulated verified GET. No webhook body, card or real plan writes.
create table simulation.lookups (
  intent uuid primary key references simulation.intents,
  payment uuid not null unique
);
create function simulation.reconcile(p_intent uuid, p_reference uuid, p_now timestamptz, p_get jsonb)
returns text language plpgsql set search_path='' as $$
declare
  i simulation.intents%rowtype;
  c simulation.contracts%rowtype;
  accepted boolean;
  bound uuid;
  outcome text;
begin
  select * into strict c from simulation.contracts
    where org=(select org from simulation.intents where id=p_intent) for update;
  select * into strict i from simulation.intents where id=p_intent for update;
  if p_now is null or i.sent_at is null or p_now<i.sent_at then raise invalid_parameter_value; end if;
  -- A timeout can be resolved only by fresh evidence. Never start a second payment.
  if p_get is null then return simulation.observe(i.id,p_now,'unknown'); end if;
  accepted := p_reference is not null and p_get @> jsonb_build_object(
    'test',true,'id',p_reference,
    'amount',jsonb_build_object('value',to_char(i.amount_minor/100.0,'FM99999990.00'),'currency',i.currency),
    'metadata',jsonb_build_object('billing_mode','automatic','org_id',c.org,'purpose','plan',
      'user_id',c.buyer,'plan_id',i.plan,'order_id',i.id));
  outcome := case
    when p_get @> '{"status":"succeeded","paid":true}' then 'paid'
    when p_get @> '{"status":"canceled","paid":false}' then 'declined'
    when p_get @> '{"status":"pending","paid":false}' or
         p_get @> '{"status":"waiting_for_capture","paid":true}' then 'unknown'
  end;
  if accepted and outcome is not null then
    insert into simulation.lookups values(i.id,p_reference) on conflict do nothing;
    select payment into bound from simulation.lookups where intent=i.id;
    if bound=p_reference then
      if i.state='declined' and outcome='declined' then return 'duplicate'; end if;
      return simulation.observe(i.id,p_now,outcome,bound,i.amount_minor,i.currency);
    end if;
  end if;
  update simulation.intents set state='review' where id=i.id and state in ('sending','unknown');
  return 'review';
end $$;

do $$
declare
  receipt jsonb:=current_setting('simulation.receipt')::jsonb;
  org uuid:='20000000-0000-4000-8000-000000000002';
  buyer uuid:='10000000-0000-4000-8000-000000000004';
  payment uuid:=(receipt->>'id')::uuid;
  ref uuid:=(receipt#>>'{metadata,order_id}')::uuid;
  due timestamptz;
  trial constant timestamptz:='2025-03-01 10:00:00Z';
  i uuid;
  bad jsonb;
  renewal jsonb;
  next_due timestamptz;
  other uuid:=gen_random_uuid();
begin
  insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats)
    values('studio',1,'Studio',17000,'RUB',720,5);
  perform set_config('request.jwt.claim.sub',buyer::text,true);
  due:=simulation.start_trial(org,'studio',trial);
  perform simulation.consent(org,true,trial);
  with coupon as (
    insert into simulation.coupons(plan,revision,amount_off,remaining,expires_at)
      values('studio',1,4655,1,due+interval '1 day') returning id
  ) insert into simulation.codes select 'FIRST',id from coupon;
  i:=simulation.prepare(org,due,'FIRST');
  assert (select amount_minor=12345 and list_minor=17000 from simulation.intents where id=i);
  -- Pin the generated test reference to the shared Edge fixture before sending.
  update simulation.intents set id=ref where id=i;
  assert simulation.begin_attempt(ref,due)='send';
  assert simulation.reconcile(ref,null,due,null)='unknown';
  assert simulation.begin_attempt(ref,due)='unknown';

  for bad in select value from jsonb_array_elements(jsonb_build_array(
    receipt||'{"test":false}', receipt-'test', receipt||'{"paid":"false"}',
    receipt||jsonb_build_object('id',other), receipt||'{"status":"other"}',
    jsonb_set(receipt,'{metadata,org_id}',to_jsonb(other)),
    jsonb_set(receipt,'{metadata,user_id}',to_jsonb(other)),
    jsonb_set(receipt,'{metadata,order_id}',to_jsonb(other)),
    jsonb_set(receipt,'{metadata,plan_id}','"standard"'),
    jsonb_set(receipt,'{metadata,billing_mode}','"manual"'),
    jsonb_set(receipt,'{amount,value}','"170.00"'),
    jsonb_set(receipt,'{amount,currency}','"USD"')))
  loop
    begin
      assert simulation.reconcile(ref,payment,due,bad)='review';
      assert simulation.begin_attempt(ref,due)='review';
      assert simulation.access_at(org,due)='free';
      raise sqlstate 'PT001';
    exception when sqlstate 'PT001' then null; end;
  end loop;
  assert simulation.reconcile(ref,payment,due,receipt||'{"status":"pending","paid":false}')='unknown';
  assert simulation.reconcile(ref,payment,due,receipt||'{"status":"waiting_for_capture"}')='unknown';
  begin
    assert simulation.reconcile(ref,other,due,receipt||jsonb_build_object('id',other))='review';
    assert simulation.access_at(org,due)='free';
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null; end;
  begin
    assert simulation.reconcile(ref,payment,due+interval '24 hours',receipt)='review';
    assert simulation.access_at(org,due)='free';
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null; end;
  assert simulation.reconcile(ref,payment,due,receipt)='paid';
  assert simulation.reconcile(ref,payment,due+interval '1 day',receipt)='duplicate';
  next_due:=due+interval '720 hours';
  assert simulation.access_at(org,next_due-interval '1 second')='paid';
  assert simulation.access_at(org,next_due)='free';
  assert simulation.prepare(org,next_due,'FIRST') is null;
  i:=simulation.prepare(org,next_due);
  assert (select amount_minor=17000 from simulation.intents where id=i);
  assert simulation.begin_attempt(i,next_due)='send';
  renewal:=jsonb_set(jsonb_set(receipt,'{metadata,order_id}',to_jsonb(i)),'{amount,value}','"170.00"');
  begin
    assert simulation.reconcile(i,payment,next_due,renewal)='review';
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null; end;
  renewal:=renewal||jsonb_build_object('id',other,'status','canceled','paid',false);
  assert simulation.reconcile(i,other,next_due,renewal)='declined';
  assert simulation.reconcile(i,other,next_due,renewal)='duplicate';
  assert simulation.access_at(org,next_due)='free';
  assert not exists(select from private.plan_receipts);
  assert not exists(select from private.notices);
end $$;
