# AGENTS.md

Контекст для coding agents, работающих с Gorecore Core.

Этот репозиторий — open-source SaaS starter. Не смешивать его с другими репозиториями или коммерческими продуктами.

Как устроены публичные документы: [README.md](README.md) — продукт; этот файл — правила для агента; [CONTRIBUTING.md](CONTRIBUTING.md) — как человек открывает pull request; [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — правила участия; [SECURITY.md](SECURITY.md) — уязвимости только приватно.

## Git

- Работать в ветках от `main`: `feat/...`, `fix/...`, `docs/...`, `chore/...`.
- Имена веток — человекочитаемые. Не использовать префиксы `cursor/` и непрозрачные суффиксы.
- **Не коммитить и не пушить напрямую в `main`.** Изменения попадают в `main` только через PR в GitHub.
- Один логический набор изменений на PR.
- После изменений ориентироваться на GitHub Actions. Локальный успешный запуск Core Gate не заменяет CI.
- Commit subjects use imperative English, e.g. `fix(billing): handle retries`.
- Не коммитить `docs/internal/`.
- Процедура веток, PR и локального гейта для человека — [CONTRIBUTING.md](CONTRIBUTING.md).

## Стек

- React + Vite в `apps/web`.
- Контракты находятся в `libs/ports` под `@gorecore/ports`.
- Адаптеры создаются обычным `new`, без DI-контейнера.
- Для mock используйте `npm run dev:demo`. Продуктовый режим требует Supabase.
- `VITE_BILLING_PROVIDER=custom` означает ЮKassa.
- Не добавлять Stripe как платёжный провайдер в Core.

## Архитектурные границы

Стабильные идентификаторы инвариантов Core и текущее покрытие проверками собраны в [INVARIANTS.md](INVARIANTS.md).

- UI работает через ports и не импортирует SDK Supabase или ЮKassa напрямую.
- Ports не импортируют React или UI.
- Источник истины для авторизации — RLS на backend. Route guards используются только для UX.
- `plan_id` и стоимость тарифа не должны изменяться клиентом.
- Серверный billing flow остаётся источником истины для состояния подписки.
- Не обходить существующие ports/adapters без явной причины и отдельного решения.

## Дизайн-система

Контракт интерфейса находится в [DESIGN.md](./DESIGN.md).

- Примитивы находятся в `apps/web/src/components/ui/`.
- Не создавать собственные Button/Input/Dialog и другие базовые primitives.
- Если необходимого primitive нет в каталоге, использовать официальный shadcn-рецепт из `apps/web`, затем адаптировать импорты к структуре проекта (relative paths, не `@/`).
- Использовать semantic design tokens из `styles.css`.
- Не использовать в TSX raw colors вроде `#hex`, `bg-blue-*`, `bg-emerald-*` и аналогичные обходы semantic tokens.
- Операционные списки строить по существующему canonical recipe, а не оборачивать таблицу в декоративные Card.
- Тексты интерфейса находятся в `apps/web/src/copy.ts`. Не создавать отдельный i18n-слой без явной необходимости.
- Перед созданием нового UI-паттерна сначала проверить существующие patterns в `apps/web/src/components/patterns/` и рецепты в `DESIGN.md`.

## Изменения, которые требуют особой осторожности

Не нарушать следующие инварианты:

- tenant isolation и RLS;
- server-authoritative billing;
- границы ports/adapters;
- API key security;
- существующие design recipes;
- разделение Core и коммерческих компонентов.

При изменении этих областей сначала изучить соответствующие contracts, migrations, tests и DESIGN.md.

## Core и коммерческие компоненты

Этот репозиторий содержит только **Gorecore Core** (MIT).

Закрытые production-компоненты сюда не добавлять даже временно. Граница — публичные контракты Core, не копирование внутренних реализаций.

GitHub Actions проверяет контракт Gorecore Core. Не помещать в public workflow закрытые проверки.

## Doctor и проверки

`npm run doctor` — переносимая проверка фундамента приложения (не гигиена публичного репозитория Gorecore).

Doctor не является универсальным SAST, сертификацией безопасности или заменой полноценного security review.

Локальный Core Gate этого репозитория:

```bash
npm run core:gate
```

Он оркестрирует `doctor`, `check:ports-pure`, `check:brand`, `check:repo`, `test:auth:email-otp` и `build`. Настоящий Auth-прогон выполняется отдельно по [инструкции](docs/EMAIL_OTP.md).

Дополнительные локальные database/security smokes запускать при наличии Docker и необходимых сервисов.

Не считать локальное «зелёное» состояние заменой GitHub Actions.

## Публичный контур

Gorecore Core не является сертифицированным решением по 152-ФЗ.

Не делать в коде, документации или UI утверждений о сертификации, compliance или security guarantees, которых проект фактически не предоставляет.

Не добавлять секреты или локальные credentials в git:

- `.env`
- `.env.local`
- `supabase/.env`
- реальные API keys
- реальные payment credentials

## Не делать

- Не импортировать SDK Supabase или ЮKassa непосредственно в UI.
- Не добавлять Stripe в Core.
- Не писать `plan_id` с клиента в обход серверного billing flow.
- Не использовать route guards как механизм авторизации.
- Не обходить RLS.
- Не изобретать базовые UI primitives.
- Не хардкодить raw colors в TSX.
- Не менять design tokens, radius или размеры базовых компонентов без явного изменения DESIGN.md.
- Не смешивать Core с коммерческими production-компонентами.
- Не публиковать подробности уязвимости в задачах или PR. Только приватно, см. [SECURITY.md](SECURITY.md).
