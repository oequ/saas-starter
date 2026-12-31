-- Synthetic Auth rows only. Run in a transaction on a disposable test database.
insert into auth.users(id,email) values
 ('00000000-0000-4000-8000-000000000001','primary@example.invalid'),
 ('00000000-0000-4000-8000-000000000002','other@example.invalid');
set local timezone = 'UTC';
insert into auth.sessions(id,user_id,user_agent,created_at,refreshed_at,not_after) values
 ('11111111-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','Windows Chrome/42 Edg/42',now()-interval '2 days',null,null),
 ('11111111-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','iPhone like Mac OS X Safari/12',now()-interval '1 day',now(),null),
 ('11111111-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','private-client',now(),null,null),
 ('11111111-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','expired-client',now(),null,now()-interval '1 second');
insert into auth.audit_log_entries(id,created_at,payload)
select gen_random_uuid(), now() - n * interval '1 minute',
  jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000001','action','login',
    'actor_username','hidden', 'traits', jsonb_build_object('provider','email'))
from generate_series(1,12) n;
insert into auth.audit_log_entries(id,created_at,payload) values
 (gen_random_uuid(),now(),'{"actor_id":"00000000-0000-4000-8000-000000000002","action":"login"}'),
 (gen_random_uuid(),now(),'{"actor_id":"00000000-0000-4000-8000-000000000001","action":"token_refreshed"}');

set local timezone = 'America/New_York';
set local role anon;
select public.check_account_session();
do $$ begin
  assert not has_function_privilege(current_user, 'public.account_security_snapshot()', 'EXECUTE');
  assert not has_function_privilege(current_user, 'public.account_login_history()', 'EXECUTE');
end $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"session_id":"11111111-0000-4000-8000-000000000001","aal":"aal1"}';
do $$
declare s jsonb;
begin
  assert not has_table_privilege(current_user, 'auth.sessions','select');
  s := public.account_security_snapshot();
  assert s->>'enforced' = 'false';
  perform public.check_account_session();
  s := public.account_security_snapshot();
  assert s->>'enforced' = 'true';
  assert jsonb_array_length(s->'sessions') = 2;
  assert s#>>'{sessions,0,current}' = 'true';
  assert s#>>'{sessions,0,browser}' = 'Edge';
  assert s#>>'{sessions,1,device}' = 'iPhone';
  assert s#>>'{sessions,1,current}' = 'false';
  assert (s#>>'{sessions,1,lastActiveAt}')::timestamptz = now();
  assert not (s ? 'history');
  assert s::text !~ 'private-client|expired-client|Safari/12';
  s := public.account_login_history();
  assert jsonb_array_length(s) = 10;
  assert s#>>'{0,method}' = 'email';
  assert s::text !~ 'hidden|private-client|expired-client|Safari/12';
end $$;

set local request.jwt.claims = '{}';
do $$ begin
  perform public.check_account_session();
  raise exception 'missing session accepted';
exception when sqlstate 'PT401' then null;
end $$;
set local request.jwt.claims = '{"session_id":"invalid"}';
do $$ begin
  perform public.check_account_session();
  raise exception 'malformed session accepted';
exception when sqlstate 'PT401' then null;
end $$;
set local request.jwt.claims = '{"session_id":"11111111-0000-4000-8000-000000000003","aal":"aal2"}';
do $$ begin
  perform public.account_login_history();
  raise exception 'foreign session accepted';
exception when sqlstate 'PT401' then null;
end $$;
set local request.jwt.claims = '{"session_id":"11111111-0000-4000-8000-000000000004","aal":"aal2"}';
do $$ begin
  perform public.check_account_session();
  raise exception 'expired session accepted';
exception when sqlstate 'PT401' then null;
end $$;

reset role;
delete from auth.audit_log_entries where payload->>'actor_id' = '00000000-0000-4000-8000-000000000001';
insert into auth.audit_log_entries(id,created_at,payload) values
 (gen_random_uuid(),now()-interval '31 days','{"actor_id":"00000000-0000-4000-8000-000000000001","action":"login"}'),
 (gen_random_uuid(),now(),'{"actor_id":"00000000-0000-4000-8000-000000000001","action":"login","traits":{"provider":"private"}}');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at)
values (gen_random_uuid(),'00000000-0000-4000-8000-000000000001','totp','unverified',now(),now());
set local role authenticated;
set local request.jwt.claims = '{"session_id":"11111111-0000-4000-8000-000000000001","aal":"aal1"}';
do $$ declare history jsonb;
begin
  perform public.check_account_session();
  history := public.account_login_history();
  assert jsonb_array_length(history) = 1 and history#>>'{0,method}' = 'other';
end $$;
reset role;
update auth.mfa_factors set status='verified' where user_id='00000000-0000-4000-8000-000000000001';
update auth.sessions set aal='aal2' where id='11111111-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"session_id":"11111111-0000-4000-8000-000000000001","aal":"aal1"}';
do $$ begin
  perform public.check_account_session();
  raise exception 'second factor skipped';
exception when sqlstate 'PT403' then null;
end $$;
set local request.jwt.claims = '{"session_id":"11111111-0000-4000-8000-000000000001","aal":"aal2"}';
select public.check_account_session();
select public.account_security_snapshot();
reset role;
update auth.sessions set aal='aal1' where id='11111111-0000-4000-8000-000000000001';
set local role authenticated;
do $$ begin
  perform public.account_security_snapshot();
  raise exception 'downgraded session accepted';
exception when sqlstate 'PT403' then null;
end $$;
reset role;
delete from auth.sessions where id = '11111111-0000-4000-8000-000000000001';
set local role authenticated;
do $$ begin
  perform public.check_account_session();
  raise exception 'revoked session accepted';
exception when sqlstate 'PT401' then null;
end $$;
reset role;
