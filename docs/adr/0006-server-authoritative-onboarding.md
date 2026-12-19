# ADR 0006: Server-authoritative onboarding boundary

## Контекст

Техническая auth identity может появиться раньше продуктового аккаунта. Автоматический claim приглашений при создании `auth.users` смешивал эти этапы: новая identity могла получить membership до фиксации актуального согласия и до определения корректного destination.

UI-проверки и route guards не могут обеспечивать этот порядок. Он должен сохраняться при повторном запросе, восстановлении сессии и прямом обращении к API.

## Решение

Core вводит AI-нейтральный `OnboardingPort` и серверные RPC со следующими обязанностями:

1. Backend хранит текущие версии оферты и политики.
2. Согласие фиксируется с server timestamp и `subject_id`; переданная клиентом версия обязана совпадать с текущей.
3. Backend выбирает ровно один destination в порядке: существующий membership, claimable invitation, создание первого workspace.
4. Invitation claim выполняется явно для одной backend-выбранной инвайтации и только после актуального согласия и backend-validated email.
5. `create_organization` применяет те же preconditions.
6. Автоматический trigger и клиентские вызовы массового `claim_my_invitations` отключены.

`OnboardingPort` не управляет приглашениями, не выполняет sign-in и не заменяет `AuthPort`/`OrgPort`. Provider-specific OAuth/OIDC и коммерческие design recipes остаются за границей Core.

## Последствия

- Первый workspace больше не определяется отсутствием данных в клиентском кеше.
- Повторный вызов destination resolver безопасен и не создаёт workspace.
- External identity может существовать до согласия, но не получает через onboarding membership или новый workspace.
- Реальная интеграция внешнего провайдера обязана записать verified-email evidence доверенным server-side процессом; клиент не имеет write-доступа к этой таблице.
- Изменение текущих версий документов переводит старое evidence в неактуальное для нового onboarding-действия, не изменяя историческую запись.
