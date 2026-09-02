# Domain

## Onboarding

Admin creates a partner. **No public registration.**

UI statuses: `approved | active | suspended | terminated`.

`active` requires a `PartnerAgreement` with a manual `agreement_reference` (not an e-offer).

Legal: `npd | ip | company` plus `inn`.

## Referral

`ReferralLink.code` looks like `ABC7K2` (six chars, unambiguous alphabet).

Canonical URL: `https://gorecore.ru/?ref=<code>`. This package **does not** change gorecore.ru.

Dev capture: `/mock/ref/:code` records a `ReferralTouch` with an opaque `visitorKey` (not IP).

## Attribution (v1)

- Window: 30 days.
- Last **eligible** touch **before** `CustomerRegistered.occurredAt`.
- Lock on `CustomerRegistered`. Existing attribution is immutable.
- No cross-device graph.
- No silent `UPDATE`. Correction is `AttributionCorrection` + required `reason` (P-004). Engine method exists; v1 UI does not expose it.

Eligible touch: owning partner `status = active` at attribution time.

### Cookie gap

Frozen commerce events do not include the referral cookie. Until Integration Iter, mock `CustomerRegistered` may set `referralCode` and/or `visitorKey` (DOGFOOD DG-004).

## Commission rule

Versioned rule `gorecore-partner-v1`:

| Field | v1 |
| --- | --- |
| `rate_bps` | 2000 (20%) |
| qualifying window | 12 months from attribution |
| hold | 30 days |

Every commission **snapshots** `rule_id`, `rate_bps`, `qualifying_amount`, `commission_amount` (P-005). Do not scatter the rate.

Amount math (integer RUB, matching acceptance: 10_000 → 2_000):

```text
commission_amount = trunc(qualifying_amount * rate_bps / 10_000)
```

## Ledger

Never `partner.balance +=`.

Accrual only if locked attribution **and** a normalized `PaymentSucceeded` (P-003), currency `RUB`, partner active, commercial account not closed, payment inside the 12-month window.

`event_id` UNIQUE (P-002). Replay is a no-op.

`pending` → after hold (admin `releaseEligible` / test clock) → `available`.

Refund → `CommissionAdjustment` (negative ledger), never delete (P-007).

Projection: `pending | available | paid_lifetime`.

## Payout

Admin records `amount`, `paid_at`, `reference`, `note`. Each `PayoutItem` points at **released** (`available`) ledger entries (P-006). No bank API. No “mark balance paid” without items.

## Public ids

Commission public id: `COM-K91F2` (random, **not** a global sales sequence).

## PII (P-008)

Partner UI never shows customer email, name, phone, IP, or payment instrument. Drill-down uses `COM-…` only. Opaque `customerId` stays off the partner dashboard.
