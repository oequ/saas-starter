-- Test a held lease and a competing worker in independent database sessions.
select private.notify_buyer('20000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000004','payment_confirmed',gen_random_uuid());
do $$
declare
  connection text:='host=127.0.0.1 dbname=postgres user=postgres port='||current_setting('port');
  lease uuid;
  other uuid;
begin
  perform dblink_connect('worker',connection);
  perform dblink_exec('worker','begin');
  select token into strict lease from dblink('worker','select public.reserve_notice()') as t(token uuid);
  assert lease is not null;
  perform set_config('lock_timeout','2s',true);
  assert public.reserve_notice() is null;
  perform dblink_exec('worker','rollback');
  other:=public.reserve_notice();
  assert other is not null and lease<>other;
  assert public.dispatch_notice(lease) is null;
  assert public.dispatch_notice(other)->>'kind'='payment_confirmed';
  assert public.finish_notice(other,'accepted');
  perform dblink_disconnect('worker');
end $$;
