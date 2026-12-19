import fs from 'node:fs';
import path from 'node:path';

describe('server-authoritative onboarding migration', () => {
  const migration = ['0000_core.sql', '0036_onboarding.sql'].map(file =>
    fs.readFileSync(path.join(process.cwd(), 'supabase/migrations', file), 'utf8'),
  ).join('\n');
  const authAdapter = fs.readFileSync(
    path.join(
      process.cwd(),
      'libs/data-access-supabase/src/lib/supabase-auth.adapter.ts',
    ),
    'utf8',
  );

  it('leaves automatic invitation claiming disabled', () => {
    expect(
      migration.lastIndexOf(
        'drop trigger if exists on_auth_user_claim_invitations on auth.users',
      ),
    ).toBeGreaterThan(
      migration.lastIndexOf(
        'create trigger on_auth_user_claim_invitations',
      ),
    );
    expect(authAdapter).not.toContain("rpc('claim_my_invitations')");
  });

  it('gates destination, claim, and workspace creation on backend evidence', () => {
    expect(migration).toContain(
      'create or replace function public.resolve_onboarding_destination()',
    );
    expect(migration).toContain(
      'create or replace function public.claim_onboarding_invitation(',
    );
    expect(migration).toContain(
      'private.has_current_legal_acceptance(v_uid)',
    );
    expect(migration).toContain(
      'private.has_backend_verified_email(v_uid)',
    );
  });

  it('keeps legal evidence server-timestamped and subject-bound', () => {
    expect(migration).toContain(
      'accepted_at timestamptz not null default statement_timestamp()',
    );
    expect(migration).toContain(
      'subject_id uuid not null references auth.users (id) on delete cascade',
    );
    expect(migration).toContain("'email_password_signup'");
  });
});
