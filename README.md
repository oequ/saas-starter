# 🩸 Gorecore — SaaS Starter для React

[Модульное подключение Core](docs/MODULES.md) · [Серверные модули и обновления](docs/SERVER_MODULES.md) · Сборка локального пакета без React и демо через `npm run core:pack`.

**Production-oriented SaaS starter для React с российским billing-контуром и архитектурой, рассчитанной на разработку с coding agents.**

Gorecore — фундамент для B2B SaaS с рабочими пространствами, управлением участниками, тарифами Free / Pro / Team, авторизацией, API-ключами и интеграцией биллинга через **ЮKassa**.

Архитектура построена вокруг явных портов и адаптеров. UI работает через доменные контракты, а фундаментальные архитектурные и security-инварианты Gorecore Core проверяются автоматически.

[Демо без реальных платежей](https://oequ.github.io/saas-starter/) · [Предыдущая версия на Angular](https://github.com/oequ/saas-starter/tree/archive/pre-gorecore)

## Модули

- [Безопасность аккаунта](docs/ACCOUNT_SECURITY.md) и [уведомления](docs/NOTIFICATIONS.md).
- [Версии тарифов](docs/PLAN_VERSIONS.md), [платежи](docs/YOOKASSA.md) и [фоновые задачи](docs/WORK_QUEUE.md).
- [Панель операций](docs/OPERATIONS.md) и [история платежа](docs/OPERATION_TRACES.md).
- [Проверка установки](docs/PRODUCT_CHECK.md) и [порядок обновления](docs/SERVER_MODULES.md).

## Быстрый старт

Для первого запуска нужны Node 22+ и npm 11+:

```bash
node -v
npm -v
```

Docker подключается позже, при переходе к локальному Supabase.

```bash
git clone git@github.com:oequ/saas-starter.git
cd saas-starter
npm ci
npm run dev:demo
```

Каталог после clone называется `saas-starter` — это текущий slug репозитория на GitHub.

Вариант через HTTPS:

```bash
git clone https://github.com/oequ/saas-starter.git
```

Для демонстрации файл `.env.local` не нужен. Команды `npm run dev` и `npm run build` требуют настроенного Supabase.

В mock-режиме email предзаполнен; после запроса используется демонстрационный код `000000`, письма не отправляются. Mock предназначен для знакомства с интерфейсом и локальной разработки.

Откройте:

```text
http://localhost:4300
```

Если порт `4300` занят, Vite выберет следующий доступный порт и выведет фактический URL в терминале.

После запуска откройте второй терминал в каталоге проекта и проверьте Core:

```bash
npm run doctor
npm run build:demo
```

На чистом дереве Gorecore Doctor выводит:

```text
PASS
```

Перед pull request используйте Core Gate:

```bash
npm run core:gate
```

Дополнительные проверки и workflow для изменений описаны в [CONTRIBUTING.md](CONTRIBUTING.md).

## Что входит в Gorecore Core

- единый вход и регистрация по коду из письма, парольный вход и восстановление доступа;
- server-authoritative consent и выбор onboarding destination;
- рабочие пространства и управление участниками;
- тарифы Free / Pro / Team;
- billing-интеграция через ЮKassa;
- API-ключи с префиксом `gc_`;
- юридические страницы и шаблоны;
- Postgres + RLS;
- архитектура ports / adapters;
- Gorecore Doctor;
- локальные и CI-проверки архитектурных и security-инвариантов.

## Архитектура

Настройка настоящего входа по коду, контракт AuthPort и команды проверки описаны в [Email OTP](docs/EMAIL_OTP.md).

```text
apps/web
React + Vite + shadcn

libs/ports
Доменные контракты без привязки к UI-фреймворку

libs/adapters-mock
Mock-адаптеры для локальной разработки

libs/data-access-supabase
Supabase-адаптеры

supabase/migrations
Postgres + RLS + billing schema

supabase/functions
ЮKassa + server-side billing operations
```

UI работает через порты:

```text
AuthPort
OnboardingPort
OrgPort
BillingPort
ApiKeysPort
```

React-код взаимодействует с инфраструктурой через эти контракты. SDK Supabase и реализация платёжного провайдера остаются внутри соответствующих адаптеров.

Так архитектурные границы сохраняются по мере развития приложения — независимо от того, вносит изменения разработчик или coding agent.

## Проверка изменений

Gorecore рассчитан на разработку с coding agents.

Core содержит автоматические проверки фундаментальных архитектурных и security-инвариантов:

```bash
npm run core:gate
```

Команда оркестрирует `doctor`, `check:ports-pure`, `check:brand`, `check:repo` и `build`. Эти проверки контролируют контракт проекта, включая:

- границы между доменными портами и инфраструктурными адаптерами;
- правила размещения и использования секретов;
- tenant isolation и RLS-контракты;
- server-side authority для критических параметров биллинга;
- публичную идентичность Gorecore;
- наличие обязательных документов репозитория;
- корректность production build.

**Gorecore Doctor** проверяет фундамент приложения. Он не проверяет гигиену публичного репозитория Gorecore.

Более специализированные проверки дополняют его: архитектурные границы портов, публичная идентичность, обязательные документы и production build. Вместе они составляют Core Gate.

Core Gate запускается через GitHub Actions.

Порядок работы с pull request и команды для расширенной локальной проверки описаны в [CONTRIBUTING.md](CONTRIBUTING.md).

## После знакомства: Supabase

Первый запуск работает на mock-адаптерах.

Следующий шаг — локальный запуск Supabase-адаптера. Для него используются Docker и [Supabase CLI](https://supabase.com/docs/guides/cli), подключённый через devDependencies проекта.

После обновления проекта сначала выполните `npm ci`. Раздел `[local_smtp]` в конфигурации локальной почты требует CLI версии 2.108.0 или новее. При переносе своего проекта обновите CLI до смены имени раздела. См. [руководство Supabase по переходу на CLI v3](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3).

```bash
npm run db:start
npm run db:reset
```

Затем включите Supabase-адаптер в локальном `.env.local`:

```text
VITE_GORECORE_PORTS=supabase
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable из supabase status>
VITE_BILLING_PROVIDER=custom
```

`.env.local` остаётся локальным файлом окружения. Для прежнего ключа `anon` оставьте `VITE_SUPABASE_PUBLISHABLE_KEY` пустым и задайте `VITE_SUPABASE_ANON_KEY`. Если заполнены обе переменные, приоритет у publishable. Используйте в браузере только [публичные ключи Supabase](https://supabase.com/docs/guides/api/api-keys). Ключи `secret` и `service_role` должны оставаться на сервере.

`VITE_BILLING_PROVIDER=custom` выбирает внешний billing-адаптер. В текущей реализации Gorecore Core этот адаптер работает через ЮKassa.

## ЮKassa

Gorecore Core содержит billing-интеграцию с **ЮKassa**.

Для локальной разработки sandbox-credentials задаются в `supabase/.env`. Шаблон:

```bash
cp supabase/.env.example supabase/.env
```

Переменные:

```text
YOOKASSA_SHOP_ID
YOOKASSA_SECRET_KEY
YOOKASSA_RETURN_URL=http://localhost:4300/workspace/settings/billing?yookassa=return
ALLOWED_REDIRECT_ORIGINS=http://localhost:4300
```

После настройки запустите Edge Functions:

```bash
npm run functions:serve
```

При локальной разработке checkout возвращает пользователя в приложение, после чего статус платежа проверяется отдельно.

Для интеграционных проверок используется sandbox ЮKassa. Тестовые карты описаны в [документации ЮKassa](https://yookassa.ru/developers/payment-acceptance/testing-and-going-live/testing).

Для локальных автоматических проверок и CI доступен stub:

```text
YOOKASSA_SMOKE_STUB=1
```

Sandbox остаётся основным способом проверки реального взаимодействия с API ЮKassa.

Цены тарифов определяются на сервере. Сервер остаётся источником истины для стоимости подписки и критических billing-параметров.

При возврате из ЮKassa приложение проверяет платёж и обновляет тариф. Если подтверждение получено, а тариф загрузить не удалось, обновите страницу в той же вкладке. Повторно оплачивать заказ не нужно.

Подробнее: [docs/YOOKASSA.md](docs/YOOKASSA.md).

## Gorecore Doctor

Запуск:

```bash
npm run doctor
```

Ожидаемый результат на чистом Gorecore Core:

```text
PASS
```

Проверка самого механизма Doctor:

```bash
npm run doctor:self-test
```

Self-test использует fixtures с преднамеренно нарушенным контрактом и подтверждает, что Doctor обнаруживает проблему.

## Security-проверки

Расширенный локальный набор security smokes запускается командой:

```bash
npm run test:security
```

Эти проверки дополняют Gorecore Doctor сценариями, для которых требуется локальная инфраструктура.

При production-развёртывании владелец системы обеспечивает требования к обработке персональных данных, инфраструктуре и эксплуатации, применимые к своему продукту и сценарию использования.

Процесс приватного сообщения об уязвимостях описан в [SECURITY.md](SECURITY.md).

## Скрипты

| Команда | Назначение |
|---------|------------|
| `npm run dev` | локальная разработка |
| `npm run build` | typecheck + production build |
| `npm run check:ports-pure` | проверка архитектурных границ портов |
| `npm run check:brand` | проверка публичной идентичности Gorecore |
| `npm run check:repo` | наличие обязательных документов репозитория |
| `npm run core:gate` | оркестрация Doctor, architecture, brand, repo, тестов, упаковки Core и сборок |
| `npm run db:start` | запуск локального Supabase |
| `npm run db:reset` | сброс локальной базы данных |
| `npm run doctor` | базовая проверка инвариантов Gorecore Core |
| `npm run doctor:self-test` | проверка механизма Gorecore Doctor |
| `npm run test:security` | полный набор локальных security smokes |

## Для coding agents

Правила работы coding agent с репозиторием описаны в [AGENTS.md](AGENTS.md).

Архитектурные и security-контракты Core собраны в [INVARIANTS.md](INVARIANTS.md).

UI-контракт и визуальные правила Gorecore находятся в [DESIGN.md](DESIGN.md).

Coding agent работает с явными контрактами репозитория, а автоматические проверки подтверждают сохранность фундамента после изменений.

**Agent writes the code. Gorecore verifies the foundation.**

## Участие

Процесс внесения изменений описан в [CONTRIBUTING.md](CONTRIBUTING.md).

Правила взаимодействия участников проекта — в [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

Процесс приватного сообщения об уязвимостях — в [SECURITY.md](SECURITY.md).

## Лицензия

MIT. См. [LICENSE](LICENSE).
