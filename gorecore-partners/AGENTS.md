# gorecore-partners (Dogfood 2A)

Standalone partner program. **Do not** import `libs/*`, Stripe, YooKassa, or sibling commerce.

## Commands

```bash
cd gorecore-partners
npm run doctor
npm run check:ports-pure
npm run test:partners
npm run build
npm run dev          # http://localhost:4300
npm run gate         # all of the above except dev
```

From repo root: `npm run test:partners`.

## Rules

1. Features / UI talk to ports only (`PartnerPort`, `CommerceEventConsumer`).
2. `src/ports` must stay free of `@angular`, `rxjs`, `InjectionToken`, Supabase, Stripe, YooKassa.
3. Money lives in `PartnerEngine` + SQL contract. Never `partner.balance +=`.
4. Customer PII never appears on partner UI (P-008).
5. No silent attribution rewrite, amount edits, or ledger deletes.
6. Friction with Core → `DOGFOOD.md` `DG-*`. Do not quietly disable Doctor.
7. English only in this folder (commits, docs, UI, comments).

## Layout

```text
src/ports/          # framework-free contracts
src/domain/         # engine, mock commerce, codes, money
src/pages/          # dashboard, admin, mock injector
supabase/migrations # RLS + REVOKE contract
tests/              # 10 acceptance cases + schema/PII guards
```
