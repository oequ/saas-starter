# Gorecore Core Invariants

Инварианты Gorecore Core описывают свойства, которые должны выполняться для **текущего состояния репозитория**. Этот файл — индекс: стабильные идентификаторы, ссылка на канон и известное покрытие проверками. Канон остаётся в указанных документах, не здесь.

Где контракт проверяется автоматически, индекс указывает соответствующие проверки и их coverage. Coverage `documented` — нормальное состояние контракта: он определён, automated detector пока отсутствует. Coverage показывает существующие способы автоматической проверки в заявленном scope; он не означает исчерпывающего доказательства контракта.

## Как читать индекс

У каждой записи четыре поля:

- **Invariant ID** — стабильный идентификатор контракта (`ARCH`, `SEC`, `UI`, `REP`).
- **Канон** — раздел документа-источника, не копия правила.
- **Checks** — команды, коды диагностик Gorecore Doctor (`GC-*`) или «—».
- **Coverage** — значение из словаря в конце файла.

`GC-*` — коды диагностик Gorecore Doctor, не идентификаторы инвариантов. Один check может давать несколько диагностик; один инвариант — несколько checks.

## Architecture

### ARCH-001

Доменные ports остаются независимыми от SDK фреймворка и инфраструктуры.

- **Канон:** [AGENTS.md → Архитектурные границы](AGENTS.md#архитектурные-границы) (ports без React/UI).
- **Checks:** `npm run check:ports-pure`
- **Coverage:** `static-partial`

Текущий check: известный denylist (React, Angular leftover, Supabase, адаптеры Core, `apps/`) и relative import, чей resolved path выходит из `libs/ports`. Контракт шире: независимость ports от любых инфраструктурных SDK.

### ARCH-002

Клиентский код обращается к инфраструктуре через ports и адаптеры Gorecore.

- **Канон:** [AGENTS.md → Архитектурные границы](AGENTS.md#архитектурные-границы); [ADR 0002 → Решение](docs/adr/0002-billing-multi-provider.md#решение) (UI знает только `BillingPort`).
- **Checks:** `npm run check:ports-pure` (прямой import `@supabase` в `apps/web/src`)
- **Coverage:** `static-partial`

### ARCH-003

Server-only зависимости и возможности остаются за границей клиентского runtime.

- **Канон:** [AGENTS.md → Архитектурные границы](AGENTS.md#архитектурные-границы) (инфраструктурные SDK не в UI).
- **Checks:** —
- **Coverage:** `documented`

### ARCH-004

Приложение с одним входом через Core собирается без адаптеров биллинга, организаций, React и демо. Дополнительные модули подключаются по отдельности.

- **Канон:** [Модульное подключение Core](docs/MODULES.md)
- **Checks:** `npm run core:pack` в составе `npm run core:gate`
- **Coverage:** `static + runtime`

### ARCH-005

Клиентский пакет и серверный набор используют единый номер релиза. Применённые миграции сохраняют порядок и контрольные суммы. Функции подключаются по зависимостям модулей.

- **Канон:** [Серверные модули и обновления](docs/SERVER_MODULES.md)
- **Checks:** `npm run test:core:server`, `npm run test:core:product`, `npm run core:pack`, отдельно `npm run test:core:db`
- **Coverage:** `static + runtime`

## Security

### SEC-001

Tenant-данные изолируются через RLS.

- **Канон:** [SECURITY.md → Что считать уязвимостью](SECURITY.md#что-считать-уязвимостью) (tenant isolation / RLS); `supabase/migrations`.
- **Checks:** диагностики Gorecore Doctor `GC-003`, `GC-006`; [`npm run test:core:db`](scripts/test-workspace-access.sql); `npm run test:security:owner-insert`; `npm run test:security:invoice-select`; `npm run test:security:billing-plan-writes`
- **Coverage:** `static + runtime`

### SEC-002

Приватные credentials остаются за пределами клиентской поверхности.

- **Канон:** [AGENTS.md → Публичный контур](AGENTS.md#публичный-контур)
- **Checks:** диагностики Gorecore Doctor `GC-001`, `GC-002`
- **Coverage:** `static-partial`

### SEC-003

Источник истины по тарифу и оплате остаётся на сервере.

- **Канон:** [AGENTS.md → Архитектурные границы](AGENTS.md#архитектурные-границы) (billing authority); [ADR 0002 → Решение](docs/adr/0002-billing-multi-provider.md#решение)
- **Checks:** диагностики Gorecore Doctor `GC-004`, `GC-005`; `npm run test:security:billing-plan-writes`
- **Coverage:** `static + runtime`

### SEC-004

Новый membership или первый workspace через onboarding появляются только после актуального server-authoritative consent и backend-validated email.

- **Канон:** [ADR 0006 → Решение](docs/adr/0006-server-authoritative-onboarding.md#решение)
- **Checks:** unit/static assertions в `onboarding-sql.spec.ts`; database smoke `npm run test:security:onboarding`
- **Coverage:** `static-partial`

## UI

### UI-001

Core использует канонический набор UI-примитивов.

- **Канон:** [DESIGN.md → Примитивы](DESIGN.md#примитивы-уже-в-репо)
- **Checks:** —
- **Coverage:** `documented`

### UI-002

Core сохраняет канонические токены и геометрию примитивов.

- **Канон:** [DESIGN.md](DESIGN.md) (Freeze zinc / `--radius` / размеры Button и Input); [DESIGN.md → Токены](DESIGN.md#токены-только-semantic)
- **Checks:** —
- **Coverage:** `documented`

### UI-003

Экраны Core собираются по рецептам Layer 4.

- **Канон:** [DESIGN.md → Layer 4 / Screen Recipes](DESIGN.md#layer-4--screen-recipes)
- **Checks:** —
- **Coverage:** `documented`

## Repository

### REP-001

Публичная продуктовая идентичность остаётся Gorecore.

- **Канон:** [README.md](README.md) (продукт); [CONTRIBUTING.md](CONTRIBUTING.md) (участие и публичный контур)
- **Checks:** `npm run check:brand`
- **Coverage:** `static`

### REP-002

В репозитории Core есть обязательные публичные документы проекта. В рабочей копии Git проверка также отклоняет файлы в индексе, которые исключены корневым `.gitignore`.

- **Канон:** публичный контракт OSS: `README.md`, `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `AGENTS.md`, `DESIGN.md`, этот файл.
- **Checks:** `npm run check:repo`
- **Coverage:** `static`

Текущий check: файлы существуют в корне. Контракт не включает качество или полноту содержимого.

## Coverage

Закрытый словарь. Не расширять без отдельного решения по контракту индекса.

| Значение | Смысл |
|----------|--------|
| `documented` | Контракт определён; automated detector пока отсутствует |
| `static-partial` | Static check покрывает часть контракта |
| `static` | Контракт проверяется static analysis в заявленном scope |
| `runtime` | Контракт проверяется executable smoke или тестом |
| `static + runtime` | Есть оба уровня |
