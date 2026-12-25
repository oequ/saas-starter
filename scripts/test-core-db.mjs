import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { assemble, verify } from './core-server.mjs';

verify();
const {lock,files} = assemble(['workspaces','billing','public-api']);
const name = 'gorecore-check-' + randomUUID();
const docker = (args, input) => execFileSync('docker',args,{input, encoding:'utf8', stdio:['pipe','pipe','pipe']});
const sql = (input, db = 'postgres') => docker(
  ['exec','-i',name,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d',db,'-q'], input
);
const fixture = file => readFileSync(new URL(file, import.meta.url), 'utf8');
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
  const [baseline, ...updates] = lock.migrations;
  const migrate = (migration, db) => {
    sql('begin;\n' + files.get('migrations/'+migration) + '\ncommit;', db);
    console.log(db, 'applied', migration);
  };
  migrate(baseline, 'postgres');
  // Both paths start with the same schema. Only the upgrade carries existing data.
  sql('create database workspace_upgrade template postgres;');
  const seed = fixture('./test-workspace-fixtures.sql');
  const access = fixture('./test-workspace-access.sql');
  console.log('Workspace contracts: clean install');
  for (const migration of updates) migrate(migration, 'postgres');
  sql('begin;\n' + seed + '\n' + access + '\nrollback;');

  console.log('Workspace contracts: upgrade');
  sql(seed, 'workspace_upgrade');
  for (const migration of updates) migrate(migration, 'workspace_upgrade');
  sql('begin;\n' + access + '\nrollback;', 'workspace_upgrade');
  const terms = fixture('./test-plan-terms.sql');
  sql('begin;\n' + seed + '\n' + terms + '\nrollback;');
  sql('begin;\n' + terms + '\nrollback;', 'workspace_upgrade');
  console.log('Versioned plans: clean install and upgrade passed');
  const periods = fixture('./test-subscription-periods.sql');
  sql('begin;\n' + seed + '\n' + periods + '\nrollback;');
  sql('begin;\n' + periods + '\nrollback;', 'workspace_upgrade');
  console.log('Subscription periods: clean install and upgrade passed');

  const jobs = fixture('./test-billing-jobs.sql');
  sql('begin;\n' + seed + '\n' + jobs + '\nrollback;');
  sql('begin;\n' + jobs + '\nrollback;', 'workspace_upgrade');
  console.log('Billing jobs: clean install and upgrade passed');
  sql(`
    do $$ begin
      assert to_regprocedure('public.resolve_onboarding_destination()') is not null;
      assert to_regprocedure('public.custom_access_token_hook(jsonb)') is not null;
      assert not has_column_privilege('authenticated','public.organizations','plan_id','UPDATE');
      assert not exists (select from pg_tables where schemaname='public' and not rowsecurity);
      assert (select count(*) from public.legal_document_versions) = 2;
    end $$;
  `);
  sql(fixture('./test-atomic-payment.sql'));
  sql(fixture('./test-payment-race.sql'));
  console.log('Workspace, SQL smoke, atomic payment and concurrency tests passed');
} catch (error) {
  console.error(error.stderr || error.message);
  process.exitCode = 1;
} finally {
  docker(['rm','-f',name]);
}
