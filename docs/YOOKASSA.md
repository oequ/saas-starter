# ЮKassa (тариф, kind=plan)

UI вызывает `BillingPort.createCheckoutSession`. Для `VITE_BILLING_PROVIDER=custom` адаптер ходит в Edge `billing-yookassa-checkout`.

## Цепочка

1. Админ пространства жмёт смену тарифа (Pro/Team).
2. Edge проверяет JWT и роль admin/owner, валидирует `return_url` (`ALLOWED_REDIRECT_ORIGINS`; иначе только localhost).
3. Сумма берётся из `plan-pricing.ts`, не из тела запроса.
4. ЮKassa API v3: `POST /payments`, redirect confirmation.
5. Webhook `yookassa-webhook`: читает только `object.id`, затем **GET payment**. Телу уведомления не доверяем.
6. `recordBillingEvent` + `apply_billing_subscription` (`provider: yookassa`).
7. На localhost webhook часто не приходит: UI с `?yookassa=return` поллит `billing-yookassa-payment-status`.

Credit packs и произвольный top-up **не входят** в v0.1.

## Переменные

| Переменная | Где |
|------------|-----|
| `YOOKASSA_SHOP_ID` | `supabase/.env` (шаблон: `supabase/.env.example`) |
| `YOOKASSA_SECRET_KEY` | `supabase/.env` |
| `YOOKASSA_RETURN_URL` | `supabase/.env` |
| `YOOKASSA_SMOKE_STUB=1` | только local/CI |
| `ALLOWED_REDIRECT_ORIGINS` | CSV origins |
| `VITE_BILLING_PROVIDER=custom` | `.env.local` |

Тестовая карта: см. [документацию ЮKassa](https://yookassa.ru/developers/payment-acceptance/testing-and-going-live/testing).
