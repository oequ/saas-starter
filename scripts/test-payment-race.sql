-- Only for the disposable Postgres container created by test-core-db.mjs.
begin;
create extension dblink;
insert into public.organizations(id,name,slug)
values ('00000000-0000-4000-8000-000000000001','race','race');
commit;

do $$
declare
  conn text := 'host=127.0.0.1 dbname=postgres user=postgres port=' || current_setting('port');
  cmd text;
  finish text;
  first_result jsonb;
  second_result jsonb;
  blocked boolean;
  waiter integer;
begin
  perform dblink_connect('winner',conn);
  perform dblink_connect('waiter',conn);
  select pid into waiter from dblink('waiter','select pg_backend_pid()') as t(pid integer);
  foreach finish in array array['commit','rollback'] loop
    cmd := format('select public.apply_yookassa_payment_once(%L,%L,%L)',
      '00000000-0000-4000-8000-000000000001', 'pro', 'race-' || finish);
    perform dblink_exec('winner','begin');
    select receipt into first_result from dblink('winner',cmd) as t(receipt jsonb);
    assert first_result->>'result'='applied';
    perform dblink_send_query('waiter',cmd);
    for i in 1..200 loop
      blocked := cardinality(pg_blocking_pids(waiter)) > 0;
      exit when blocked;
      perform pg_sleep(0.01);
    end loop;
    assert blocked, 'Concurrent request did not wait for the payment transaction';
    perform dblink_exec('winner',finish);
    select receipt into second_result from dblink_get_result('waiter') as t(receipt jsonb);
    perform * from dblink_get_result('waiter') as t(receipt jsonb);
    if finish = 'commit' then
      assert second_result->>'result'='duplicate';
      assert second_result->>'period_end'=first_result->>'period_end';
    else
      assert second_result->>'result'='applied';
    end if;
  end loop;
  perform dblink_disconnect('winner');
  perform dblink_disconnect('waiter');
end $$;
