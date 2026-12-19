# ADR 0002 — Мультипровайдерный биллинг

**Статус:** принято
**Дата:** 2026-05-24

## Решение

1. UI знает только `BillingPort`. SDK ЮKassa в React нет.
2. Источник тарифа — Postgres (`organizations.plan_id`, `seats_limit`).
3. `organization_billing` + `billing_events` + RPC `apply_billing_subscription`.
4. `provider` — короткий slug (`yookassa`, …). Рантайм приложения — ЮKassa (`custom`).
5. `billingProvider: 'custom'` в приложении = ЮKassa (см. [YOOKASSA.md](../YOOKASSA.md)).
6. Схема — `0000_core.sql` (ЮKassa; без сторонних checkout-таблиц).

Клиентские роли не пишут `plan_id` (`update_organization_plan` только `service_role`).
