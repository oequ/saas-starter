import type { BillingPlan } from './models/billing.model';

// Presentation only. Checkout always uses the server price.
export const DEFAULT_BILLING_PLANS: readonly BillingPlan[] = [
  {
    id: 'free',
    name: 'Free',
    description: 'Для личных проектов и экспериментов.',
    priceAmount: 0,
    priceCurrency: 'RUB',
    interval: 'month',
    features: [
      { id: 'seats', name: 'До 3 мест', included: true, limit: 3 },
      {
        id: 'emails',
        name: '3 000 писем в месяц',
        included: true,
        limit: 3_000,
      },
      { id: 'metrics', name: 'Базовая аналитика', included: true },
      { id: 'api_keys', name: 'API-ключи с правом отправки', included: true },
    ],
    isPerSeat: false,
    isUsageBased: false,
  },
  {
    id: 'pro',
    name: 'Pro',
    description: 'Для небольших команд в продакшене.',
    priceAmount: 2490,
    priceCurrency: 'RUB',
    interval: 'month',
    features: [
      { id: 'seats', name: 'До 10 мест', included: true, limit: 10 },
      {
        id: 'emails',
        name: '50 000 писем в месяц',
        included: true,
        limit: 50_000,
      },
      { id: 'metrics', name: 'Расширенная аналитика и фильтры', included: true },
      { id: 'api_keys', name: 'API-ключи с полным доступом', included: true },
      { id: 'support', name: 'Поддержка по email', included: true },
    ],
    isPerSeat: false,
    isUsageBased: false,
  },
  {
    id: 'team',
    name: 'Team',
    description: 'Для организаций, которым нужны SSO и масштаб.',
    priceAmount: 4990,
    priceCurrency: 'RUB',
    interval: 'month',
    features: [
      { id: 'seats', name: 'До 50 мест', included: true, limit: 50 },
      {
        id: 'emails',
        name: '100 000 писем в месяц',
        included: true,
        limit: 100_000,
      },
      { id: 'sso', name: 'Единый вход (SSO)', included: true },
      { id: 'api_keys', name: 'API-ключи с полным доступом', included: true },
      { id: 'support', name: 'Приоритетная поддержка', included: true },
      { id: 'audit', name: 'Журнал аудита', included: true },
    ],
    isPerSeat: true,
    isUsageBased: false,
  },
];
