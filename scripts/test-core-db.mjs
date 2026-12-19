import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { assemble, verify } from './core-server.mjs';

verify();
const {lock,files} = assemble(['workspaces','billing','public-api']);
const name = 'gorecore-check-' + randomUUID();
const docker = (args, input) => execFileSync('docker',args,{input, encoding:'utf8', stdio:['pipe','pipe','pipe']});
const sql = input => docker(['exec','-i',name,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-q'],input);
docker(['run','--rm','--detach','--network=none','--name',name,'-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);
try {
  for (let attempt=0; ; attempt++) {
    try { docker(['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres']); break; }
    catch {
      if (attempt >= 60) throw Error('Postgres startup timeout');
      await new Promise(resolve => setTimeout(resolve,500));
    }
  }
  // Minimal Supabase identities for testing SQL only. No Auth or SMTP service.
  sql(String.raw`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create role supabase_auth_admin;
    create schema extensions;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated;
  `);
  for (const migration of lock.migrations) {
    sql('begin;\n' + files.get('migrations/'+migration) + '\ncommit;');
    console.log('Applied',migration);
  }
  sql(`
    do $$ begin
      assert to_regprocedure('public.resolve_onboarding_destination()') is not null;
      assert to_regprocedure('public.custom_access_token_hook(jsonb)') is not null;
      assert not has_column_privilege('authenticated','public.organizations','plan_id','UPDATE');
      assert not exists (select from pg_tables where schemaname='public' and not rowsecurity);
      assert (select count(*) from public.legal_document_versions) = 2;
    end $$;
  `);
  sql(readFileSync(new URL('./test-atomic-payment.sql', import.meta.url), 'utf8'));
  sql(readFileSync(new URL('./test-payment-race.sql', import.meta.url), 'utf8'));
  console.log('SQL smoke, atomic payment and concurrency tests passed');
} catch (error) {
  console.error(error.stderr || error.message);
  process.exitCode = 1;
} finally {
  docker(['rm','-f',name]);
}
