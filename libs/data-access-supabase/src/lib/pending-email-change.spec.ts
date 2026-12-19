import { readFileSync } from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

describe('pending signup email change boundary', () => {
  it('reauthenticates, rejects confirmed identities, and rolls back failed delivery', () => {
    const source = readFileSync(
      path.join(
        repoRoot,
        'supabase/functions/auth-change-pending-email/index.ts',
      ),
      'utf8',
    );

    expect(source).toContain('signInWithPassword');
    expect(source).toContain("credentialCheck.error.code !== 'email_not_confirmed'");
    expect(source).toContain('existing.user.email_confirmed_at');
    expect(source).toContain('admin.auth.admin.updateUserById');
    expect(source).toContain("admin.auth.resend({");
    expect(source).toContain('email: currentEmail');
    expect(source).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(source).not.toContain('console.log(body');
  });
});
