-- Optional account security. Connect the request check explicitly in PostgREST
-- so installing this migration never replaces a project's existing hook.
create schema if not exists private;

create function private.require_live_session()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  sid uuid;
  live_aal text;
begin
  begin
    sid := (claims->>'session_id')::uuid;
  exception when invalid_text_representation then
    raise sqlstate 'PT401' using message = 'session_required';
  end;
  select s.aal::text into live_aal from auth.sessions s
  where s.id = sid and s.user_id = actor and (s.not_after is null or s.not_after > now());
  if not found then
    raise sqlstate 'PT401' using message = 'session_required';
  end if;
  -- A token can outlive a factor being removed and the session downgraded.
  if (live_aal is distinct from 'aal2' or (claims->>'aal') is distinct from 'aal2') and exists (
    select 1 from auth.mfa_factors where user_id = actor and status = 'verified'
  ) then
    raise sqlstate 'PT403' using message = 'second_factor_required';
  end if;
  return sid;
end $$;
revoke all on function private.require_live_session() from public, anon, authenticated, service_role;

-- Called after PostgREST switches to the request role. The marker is local to
-- this transaction. Auth, Storage and Realtime have separate access controls.
create function public.check_account_session()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role', true) = 'authenticated' then
    perform set_config('gorecore.checked_session', private.require_live_session()::text, true);
  end if;
end $$;
revoke all on function public.check_account_session() from public;
grant execute on function public.check_account_session() to anon, authenticated, service_role;

-- Project only display data. Never forward a raw user agent, IP, email,
-- refresh token, MFA secret or audit payload to the browser.
create function public.account_security_snapshot()
-- Auth records refreshed_at as a UTC timestamp without time zone.
returns jsonb language plpgsql stable security definer set search_path = '' set timezone = 'UTC' as $$
declare
  actor uuid := auth.uid();
  sid uuid := private.require_live_session();
  sessions jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'current', id = sid, 'createdAt', created_at,
    'lastActiveAt', greatest(created_at, refreshed_at),
    'browser', case
      when user_agent ~* '(Edg|EdgA|EdgiOS)/' then 'Edge'
      when user_agent ~* '(Firefox|FxiOS)/' then 'Firefox'
      when user_agent ~* 'OPR/' then 'Opera'
      when user_agent ~* 'SamsungBrowser/' then 'Samsung Internet'
      when user_agent ~* '(Chrome|CriOS)/' then 'Chrome'
      when user_agent ~* 'Safari/' then 'Safari'
      else '' end,
    'device', case
      when user_agent ~* 'iPhone|iPod' then 'iPhone'
      when user_agent ~* 'iPad' then 'iPad'
      when user_agent ~* 'Android' then 'Android'
      when user_agent ~* 'Windows' then 'Windows'
      when user_agent ~* 'Macintosh|Mac OS X' then 'macOS'
      when user_agent ~* 'CrOS' then 'ChromeOS'
      when user_agent ~* 'Linux' then 'Linux'
      else '' end
  ) order by (id = sid) desc, greatest(created_at, refreshed_at) desc, id), '[]'::jsonb)
  into sessions
  from auth.sessions
  where user_id = actor and (not_after is null or not_after > now());

  return jsonb_build_object('sessions', sessions,
    'enforced', coalesce(current_setting('gorecore.checked_session', true) = sid::text, false));
end $$;
revoke all on function public.account_security_snapshot() from public, anon, service_role;
grant execute on function public.account_security_snapshot() to authenticated;

-- Fetch the optional audit log independently. Its size must not affect
-- session revocation, factor enrollment or authorization checks.
create function public.account_login_history()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  history jsonb;
begin
  perform private.require_live_session();
  select coalesce(jsonb_agg(jsonb_build_object(
    'at', created_at, 'method', case when provider in ('email','phone','google','github','apple')
      then provider else 'other' end
  ) order by created_at desc, id), '[]'::jsonb)
  into history from (
    select id, created_at, coalesce(payload->'traits'->>'provider', payload->'traits'->>'provider_type') as provider
    from auth.audit_log_entries
    where created_at >= now() - interval '30 days'
      and payload->>'actor_id' = actor::text and payload->>'action' = 'login'
    order by created_at desc, id limit 10
  ) entries;
  return history;
end $$;
revoke all on function public.account_login_history() from public, anon, service_role;
grant execute on function public.account_login_history() to authenticated;
