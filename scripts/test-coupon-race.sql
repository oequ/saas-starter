-- Uses the disposable fixture database after test-payment-race.sql has installed dblink.
begin;
insert into private.plan_versions(plan_key,revision,title,amount_minor,currency,period_hours,seats)
 values('coupon_test',1,'Test',17000,'RUB',720,5);
insert into simulation.contracts(org,buyer,plan,revision,trial_start,trial_end,consent,consent_at)
 select organization_id,user_id,'coupon_test',1,'2025-01-01 00:00Z','2025-01-08 00:00Z',gen_random_uuid(),'2025-01-01 00:00Z'
 from public.organization_members where role='owner' and organization_id in
 ('20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002');
insert into simulation.coupons(plan,revision,amount_off,remaining,expires_at)
 values('coupon_test',1,1000,1,'2025-02-01 00:00Z');
insert into simulation.codes select 'LAST',id from simulation.coupons;
commit;
do $$
declare
  connection text:='host=127.0.0.1 dbname=postgres user=postgres port='||current_setting('port');
  a text:=$q$select simulation.prepare('20000000-0000-4000-8000-000000000001','2025-01-09 00:00Z','LAST')$q$;
  b text:=$q$select simulation.prepare('20000000-0000-4000-8000-000000000002','2025-01-09 00:00Z','LAST')$q$;
  first_id uuid;
  second_id uuid;
  pid2 integer;
begin
  perform dblink_connect('a',connection);
  perform dblink_connect('b',connection);
  select pid into pid2 from dblink('b','select pg_backend_pid()') as t(pid integer);
  perform dblink_exec('a','begin');
  select id into first_id from dblink('a',a) as t(id uuid);
  assert first_id is not null;
  perform dblink_send_query('b',b);
  for n in 1..200 loop
    exit when cardinality(pg_blocking_pids(pid2))>0;
    perform pg_sleep(0.01);
  end loop;
  assert cardinality(pg_blocking_pids(pid2))>0;
  perform dblink_exec('a','commit');
  select id into strict second_id from dblink_get_result('b') as t(id uuid);
  assert second_id is null;
  assert (select remaining=0 from simulation.coupons);
  assert (select count(*)=1 from simulation.intents);
  perform dblink_disconnect('a');
  perform dblink_disconnect('b');
end $$;
