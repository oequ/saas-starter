import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../supabase/migrations/0001_partners.sql'),
  'utf8',
);

describe('schema contract', () => {
  it('unique event_id on ledger (P-002)', () => {
    expect(sql).toMatch(/event_id text unique/);
  });

  it('ledger kind XOR', () => {
    expect(sql).toMatch(/ledger_kind_xor/);
  });

  it('RLS enabled on financial tables (P-001)', () => {
    expect(sql).toMatch(/alter table partner\.ledger_entries enable row level security/);
    expect(sql).toMatch(/alter table partner\.commissions enable row level security/);
    expect(sql).toMatch(/ledger_select_member/);
  });

  it('REVOKEs financial RPCs from anon and authenticated', () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION partner\.ingest_commerce_event\(jsonb\) from public, anon, authenticated/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION partner\.release_eligible_ledger\(timestamptz\) from public, anon, authenticated/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION partner\.record_payout/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION partner\.correct_attribution/i);
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION partner\.ingest_commerce_event\(jsonb\) to authenticated/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION partner\.ingest_commerce_event\(jsonb\) to service_role/i);
  });

  it('does not grant authenticated SELECT on commerce_events', () => {
    expect(sql).not.toMatch(/grant select on partner\.commerce_events to authenticated/i);
  });
});
