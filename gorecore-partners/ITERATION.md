# Iteration 2A — Partner Program Foundation

**Agent 2.** Independent of Agent 1 commerce (YooKassa / commerce DB). Stitch later.

```text
Agent 1 commerce:  Customer → Order → Payment → Refund → Entitlement
Agent 2 partners:  Partner → Referral → Attribution → Commission → Dashboard
later:             normalized Commerce Events (likely signed HTTP webhook)
```

## In

- Admin-created partners, agreement, referral codes, mock capture URL.
- Attribution lock on `CustomerRegistered` (30-day last-touch, no silent UPDATE).
- Commission rule `gorecore-partner-v1` snapshot on each commission.
- Ledger (not `partner.balance +=`), hold, refund adjustments, manual payout items.
- Partner dashboard + admin screens. Mock commerce event injector.
- `npm run test:partners` — ten acceptance cases.

## Out

- YooKassa, bank / NPD / ORD / ERID, auto payouts.
- Public partner signup, antifraud, promo, multi-level, lifetime, rules builder, marketplace.
- Edits to public Core or `gorecore-commerce`.
- Choosing production transport (HTTP / outbox / queue). Integration Iter is separate.

## Dev surfaces

| Path | Purpose |
| --- | --- |
| `/` | Partner dashboard (session = partner) |
| `/admin/partners` | List / create |
| `/admin/partners/:id` | Activate, agreement, referral, inspect |
| `/admin/commissions` | Inspect (no amount edits) |
| `/admin/payouts` | Record manual payout against released ledger |
| `/mock-commerce` | Fire the four frozen event types |
| `/mock/ref/:code` | Dev capture of `https://gorecore.ru/?ref=` (do not mutate gorecore.ru) |
