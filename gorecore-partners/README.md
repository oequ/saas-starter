# Gorecore Partners (Dogfood 2A)

Private partner program foundation: referral → attribution → commission ledger → dashboard.
Consumes **normalized commerce events** from a mock adapter. No YooKassa. No commerce DB.

## Run

```bash
cd gorecore-partners
npm run gate
npm run dev
```

Open http://localhost:4300 — switch session between Admin, Partner A, and Partner B.

## Acceptance

`npm run test:partners` covers the ten cases in `ITERATION.md` / the Agent 2 plan.

## Core snapshot

See [`CORE_BASELINE.md`](./CORE_BASELINE.md). SHA `772fc49ec8cfb5382c4289ef329a0971475be7be`.
