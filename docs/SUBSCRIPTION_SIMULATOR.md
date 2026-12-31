# Subscription scenarios

Run `npm run test:core:db` with local Docker. Only the disposable PostgreSQL test databases load `scripts/subscription-simulator.sql`. No provider, stored payment method, application entitlement or external email is used. Do not apply this script as a production migration.

The test clock advances through a seven-day trial without a card. Expiry returns the simulated feature to the free tier. Data is retained. The original workspace buyer must opt in separately. Administrators may stop renewal. A stop releases an unused reservation and preserves paid time. A sent request must be reconciled.

A code refers to a fixed discount for one payment on one price revision. Reservations are atomic across workspaces. An invalid or expired code cannot silently become a full-price purchase. The next period uses the regular amount. The simulator freezes the price, currency, consent and reference before an attempt. A definitive decline stops that attempt. Lost replies block resubmission. After 24 hours an unresolved attempt moves to review. This cutoff is a test policy, not permission to resend.

The optional billing summary preview is display-only. Without explicit data the shell does not infer a future charge from the current period. The demo has a scheduled example and a card-free trial. A real integration must provide its own verified renewal preview and consent flow.

## Replaying a verified payment

The Edge test (`npm run test:billing:trace`) and PostgreSQL test (`npm run test:core:db`) share a synthetic test payment in `scripts/renewal-payment.json`. Both run without a payment provider. The handler reads the payment through a simulated GET and routes automatic charges to review. A failed lookup, wrong ID, malformed paid flag or invalid amount cannot mark the lookup verified. Repeated notifications and polling share the review. No automatic charge is created.

Only the test transaction rehearses a matching renewal. A 170.00 RUB period with a one-time reduction of 46.55 RUB requires exactly 123.45 RUB. Check reference, buyer, workspace, intent, purpose, plan, mode, amount, currency and test flag. Pending or waiting for capture cannot extend access. A changed reference or a late answer needs review. The next cycle returns to the list price. Its decline and replay leave access expired. No real subscription, invoice or notice should change. These examples do not test provider credentials, external webhooks or actual collection.
