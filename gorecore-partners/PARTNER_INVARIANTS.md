# Partner invariants

Financial writes run as service role (or the in-memory engine). Clients never execute financial RPCs.

| Id | Invariant |
| --- | --- |
| **P-001** | Partner A cannot read Partner B ledger, commissions, payouts, or dashboard stats. RLS: `partner_users`. Engine: actor check. |
| **P-002** | One commerce `event_id` produces at most one ledger row. Unique `event_id`. Replay is a no-op. |
| **P-003** | Commission accrues only with locked attribution **and** a normalized `PaymentSucceeded`. No attribution → no commission. |
| **P-004** | Attribution is immutable after lock. No silent UPDATE. Correction requires `AttributionCorrection.reason`. |
| **P-005** | `commission_amount = trunc(qualifying_amount * snapshot.rate_bps / 10_000)`. Rate comes from the rule snapshot, not scattered literals. |
| **P-006** | Every payout item references a **released** (`available`) ledger entry for that partner. Amount equals the sum of item amounts. |
| **P-007** | Refunds append `CommissionAdjustment` (negative ledger). History is never deleted. |
| **P-008** | Partner UI has no customer PII (email, name, phone, IP, payment details). Public commission id is `COM-…`. |

## Financial RPCs (SQL contract)

`REVOKE EXECUTE` from `anon` and `authenticated` (and `PUBLIC`) on:

- `partner.ingest_commerce_event`
- `partner.release_eligible_ledger`
- `partner.record_payout`
- `partner.correct_attribution`

`GRANT EXECUTE` only to `service_role`. Negative test: schema guard asserts REVOKE and no GRANT to `authenticated`.
