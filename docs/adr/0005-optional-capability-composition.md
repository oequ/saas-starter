# ADR 0005 — Опциональная композиция execution capability

**Статус:** принято
**Дата:** 2026-09-04

## Контекст

В текущем Core billing является обязательной частью `AppPorts` и создаётся в базовых фабриках. Из-за этого capability, которая нужна не каждому приложению, проникает в контекст, адаптеры и тестовые заглушки. Удаление billing требует переписывать несвязанные части starter’а.

Execution не должен повторить этот путь. Workflow-продукту нужны свои persistence, permissions и UI, но обычному Gorecore-приложению они не должны становиться обязательными.

## Решение

Execution подключается как отдельная opt-in capability:

1. `WorkflowPort` остаётся самостоятельным портом и не входит в обязательный `AppPorts`.
2. `createDemoPorts`, `createWebPorts` и `PortsContext` не создают execution adapter и не знают о workflow.
3. Capability имеет собственную composition-функцию и может подключаться отдельным приложением или commercial runtime.
4. Mock и Supabase adapters execution не передаются в базовые adapters и не требуют billing, metrics, emails или org constructor changes.
5. Execution-specific migrations, routes и UI не добавляются в baseline Core автоматически.
6. Публичный Core не должен требовать workflow env-переменных, таблиц или заглушек, если capability не импортирована.

## Проверяемый инвариант

Приложение, которое не использует execution, должно продолжать собираться и проходить Core Gate без:

- поля `workflow` в `AppPorts`;
- execution wiring в базовых фабриках и `PortsContext`;
- execution env/config;
- execution-specific baseline migrations;
- mock execution state.

Удаление capability должно ограничиваться её собственной composition-поверхностью и импортами потребляющего приложения.

## Последствия

- Приложение может подключить workflow явно, не загрязняя базовый starter.
- Общие модели и pure engine могут находиться в публичном Core, но их runtime adapter не становится частью базовой композиции.
- Любая новая capability сначала получает isolation check, а уже затем persistence и UI.
- Billing coupling остаётся отдельным техническим долгом; этот ADR не переписывает существующий billing flow.
