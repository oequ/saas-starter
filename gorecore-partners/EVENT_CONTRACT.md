# Frozen commerce event contract

Partner **never** talks to YooKassa and **never** reads the commerce database.

Transport (HTTP / outbox / queue) is **not** chosen in this iteration.

All events: unique `eventId`, replay-safe, `occurredAt` ISO-8601, `currency` is `RUB` when money is present.

## CustomerRegistered

```json
{
  "type": "CustomerRegistered",
  "eventId": "evt_…",
  "occurredAt": "2026-01-15T12:00:00.000Z",
  "customerId": "cus_…",
  "commercialAccountId": "acc_…"
}
```

Mock-only until Integration Iter: `referralCode`, `visitorKey` (DG-004).

## PaymentSucceeded

```json
{
  "type": "PaymentSucceeded",
  "eventId": "evt_…",
  "occurredAt": "2026-01-15T12:00:00.000Z",
  "paymentId": "pay_…",
  "orderId": "ord_…",
  "customerId": "cus_…",
  "commercialAccountId": "acc_…",
  "amount": 10000,
  "currency": "RUB"
}
```

`amount` is integer RUB (acceptance: 10_000 → commission 2_000).

## RefundSucceeded

```json
{
  "type": "RefundSucceeded",
  "eventId": "evt_…",
  "occurredAt": "2026-01-16T12:00:00.000Z",
  "refundId": "rfnd_…",
  "paymentId": "pay_…",
  "orderId": "ord_…",
  "customerId": "cus_…",
  "amount": 4000,
  "currency": "RUB"
}
```

## CommercialAccountClosed

```json
{
  "type": "CommercialAccountClosed",
  "eventId": "evt_…",
  "occurredAt": "2026-06-01T00:00:00.000Z",
  "commercialAccountId": "acc_…"
}
```

After close, no new commissions for that account.

## Dev injector

`MockCommerceAdapter` emits the same four types. UI: `/mock-commerce`.
