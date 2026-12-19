# Свой платёжный провайдер

UI использует только `BillingPort`. Postgres хранит `plan_id` / `seats_limit`. Провайдер вызывает RPC.

Для РФ в этом репозитории канон — **ЮKassa** (`billingProvider: 'custom'`, в Postgres `provider: 'yookassa'`). См. [YOOKASSA.md](./YOOKASSA.md).

Не копируйте клиентский SDK ЮKassa в React. Не выставляйте тариф из UI в обход webhook/poll.

`0000_core.sql` описывает `organization_billing`, `apply_billing_subscription` и запрет клиентской записи плана. Канон схемы — ЮKassa (`provider: 'yookassa'`), без сторонних checkout-таблиц.
