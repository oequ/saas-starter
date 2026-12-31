# Участие

Спасибо за вклад в Gorecore.

Как устроены публичные документы:

- [README.md](README.md) — что такое Gorecore и как запустить Core;
- [AGENTS.md](AGENTS.md) — правила для coding agents;
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — правила участия;
- [SECURITY.md](SECURITY.md) — как сообщать об уязвимостях;
- этот файл — как человек вносит изменения.

Заголовок коммита пишите по-английски в повелительном наклонении. Примеры

```text
fix(billing): handle checkout retries
feat(workspaces): add a member list
chore: update dependencies
docs: clarify the quick start
```

## Ветки

Создавайте ветку от `main`:

```text
feat/...
fix/...
docs/...
chore/...
```

**Не коммитьте и не пушьте напрямую в `main`.**

Изменения попадают в `main` только через pull request в GitHub.

Один pull request должен содержать один логический набор изменений.

## Что нельзя добавлять в репозиторий

Не коммитьте:

- `.env`
- приватные варианты `.env.*` (в `.env.example` оставляйте только примеры)
- дампы БД, браузерные журналы и локальные отчёты
- `supabase/.env`
- реальные API-ключи и платёжные credentials
- `docs/internal/`
- закрытые production-компоненты, не входящие в Gorecore Core

Gorecore Core — open-source SaaS foundation. Дополнительные production-компоненты распространяются отдельно и не должны добавляться в этот репозиторий даже временно.

Адаптеры в `libs/` используют обычные классы (`new`) и не используют DI-контейнер.

Не заявляйте в UI, README или документации сертификацию по 152-ФЗ.

## Перед pull request

GitHub Actions автоматически проверяет изменения в pull request и изменения в `main`.

Проверки этого gate связаны с контрактами Core через [INVARIANTS.md](INVARIANTS.md).

Перед pull request запустите Core Gate:

```bash
npm run core:gate
```

Команда оркестрирует `doctor`, `check:ports-pure`, `check:brand`, `check:repo`, контрактные проверки `test:auth:email-otp` и `build`. Настоящий Auth-прогон выполняется отдельно по [инструкции Email OTP](docs/EMAIL_OTP.md).

Проверка механизма Doctor:

```bash
npm run doctor:self-test
```

Для полного локального security-контура дополнительно требуется Docker:

```bash
npm run db:start
npm run db:reset
npm run test:security
```

Проверка `test:security:return-url` требует запущенный локальный Edge Functions server:

```bash
npm run functions:serve
```

Если Docker недоступен, запускайте docker-free проверки и указывайте это в описании pull request. Не представляйте database-dependent security smokes как пройденные без фактического запуска.

## Изменения схемы

Core использует baseline:

```text
supabase/migrations/0000_core.sql
```

После изменения baseline обновите локальную базу:

```bash
npm run db:reset
```

Перед отправкой pull request убедитесь, что локальные проверки соответствуют изменённому коду и схеме.

## Что проверяет CI

Gorecore CI проверяет базовый контракт Gorecore Core: архитектурные границы, публичную идентичность (`check:brand`), Gorecore Doctor, сборку и связанные с ними проверки.

Database-dependent security smokes выполняются локально с Docker.

Не добавляйте в публичный CI внутренние production-инструменты или закрытые проверки.
