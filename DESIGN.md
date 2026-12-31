# Design system (агенты)

Единственный UI-контракт Core. Токены и примитивы — в коде, не в памяти модели.

## Источник правды

| Что | Где |
|-----|-----|
| Токены (oklch zinc, `--radius`) | `apps/web/src/styles.css` |
| Примитивы | `apps/web/src/components/ui/` |
| Конфиг shadcn | `apps/web/components.json` (`new-york`, zinc, cssVariables) |
| `cn()` | `apps/web/src/lib/utils.ts` |
| Рецепты экранов (Layer 4) | этот файл |

Примитивы только из `apps/web/src/components/ui/`. Свой `<button>` / `<input>` / диалог с нуля — нельзя.

**Freeze:** не менять zinc, `--radius`, размеры Button/Input. Слабый UI чинится операционным рецептом, не новым zinc и не «больше воздуха». Не плодить примитивы в `ui/` под каждый экран.

Паттерны: `apps/web/src/components/patterns/`. Агент **выбирает рецепт Layer 4**, не собирает экран из Card/h1/своего toolbar.

## Примитивы (уже в репо)

`badge` `breadcrumb` `button` `card` `checkbox` `dialog` `dropdown-menu` `empty` `input` `label` `select` `separator` `sheet` `skeleton` `sonner` `table` `tabs` `textarea` `tooltip`

Импорт относительный: `../components/ui/button`. Не `@/`.

Классы примитивов — Gorecore canon: как уже лежит в `apps/web/src/components/ui/` этого репозитория, не дефолт shadcn из памяти модели. Настройки / аккаунт / auth: `<Card variant="outline">`. Тарифные карточки paywall: `variant="default"` (`rounded-xl shadow-xs`). Empty-state: `empty` (dashed).

`Label` — `mb-1.5 block text-sm font-medium`, как в `ui/label.tsx`. Не ставить `mt-1.5` на соседний `Input`. В строке «лейбл + ссылка» (логин): `className="mb-0"` на `Label`. Чекбоксы — нативный `<label className="flex …">`, не примитив `Label`.

Нет в списке → `npx shadcn@latest add <name>` из каталога `apps/web`, затем `@/` → relative **и** подогнать классы к существующим файлам в `ui/`. Не копировать примитив из головы.

Если доступен MCP shadcn: `search_items_in_registries` → `get_add_command_for_items` → CLI add. Не выдумывать пропсы: смотреть файл в `ui/` или `view_items_in_registries`.

## Токены (только semantic)

Цвет и радиус — классы Tailwind на CSS variables:

`bg-background` `text-foreground` `bg-card` `bg-primary` `text-primary-foreground` `bg-secondary` `bg-muted` `text-muted-foreground` `bg-accent` `bg-destructive` `border-border` `border-input` `ring-ring` `bg-sidebar`

Для текста на полупрозрачном фоне кнопки `destructive` используйте `text-destructive-foreground`. Этот токен сохраняет контраст текста в обеих темах при наведении и в исходном состоянии.

Радиус: `rounded-md` / `rounded-lg` (= `--radius`), не `rounded-[13px]`.

Запрещено в TSX/CSS продукта: `#hex`, `rgb()`, `oklch(...)` в className, `bg-blue-500`, `text-gray-700`, `border-zinc-200`. Исключение: только `apps/web/src/styles.css` (определение токенов).

Иконки: уже принятый набор (Lucide). Не ставить новый icon pack.

## Layer 4 — Screen Recipes

Страницы собирают выбранный рецепт целиком. Layout (shell, auth column) может быть кастомным, controls — из `ui/`. Тексты — `src/copy.ts`.

| Recipe | Status | Canonical example |
|--------|--------|-------------------|
| Settings | implemented | General / Profile |
| Resource | implemented | Members / API Keys |
| Auth | implemented | SignIn / Register / Reset |
| Detail | Operations | `Details` with `StatusLabel`, next step, trace and reference facts |

```text
Settings       implemented
  SETTINGS_PAGE_CLASS  (space-y-8)
  PageHeader
  SettingsCard × N
    form/action slots
    optional destructive (Dialog)
  Canon: General / Profile
  Also wire: Usage, Security

Resource       implemented
  OPERATIONAL_LIST_PAGE_CLASS  (flex flex-col gap-6)
  PageHeader
  OperationalToolbar
  DataRegion (loading | Empty | Table)
  optional pagination (API Keys page size)
  mutation Dialog
  Canon: Members / API Keys
  Also wire: Sessions (toolbar actions = revoke others)

Auth           implemented
  AuthLayout
  field hierarchy
  validation
  form feedback
  PasswordInput
  Canon: SignIn / Register / Reset

Detail         OperationsPage / Details (summary, status, evidence)
  PageHeader, metadata, secondary actions
  properties / activity
  destructive Dialog
  Apply when Core gets a standalone object route.
  Do not fake an etalon with in-page Tabs.

Calm entry     variant (not a fourth Layer 4 recipe)
  PageHeader + Card outline
  Canon: WorkspaceEntry
```

Billing сохраняет Calm-композицию (не Resource): `PageHeader` + `Card variant="outline"`.

Навигация секций Settings живёт в **shell sidebar**. Page content — выбранная секция.

Usage — строки/метры в `SettingsCard` (состояние аккаунта), не analytics dashboard.

### Canon

- Страница начинается с `PageHeader` и использует spacing своего recipe (`SETTINGS_PAGE_CLASS`, `OPERATIONAL_LIST_PAGE_CLASS`, или колонка `AuthLayout`).
- Operational data region использует Table напрямую внутри Resource.
- Usage внутри Settings отображается через строки/метры `SettingsCard`.
- Поля пароля используют `PasswordInput`.
- Навигация секций Settings живёт в shell sidebar; page content отвечает за выбранную секцию.

Title → description внутри `PageHeader`: `gap-2` (уже в компоненте). `PageHeader`: `title`, optional `description`, optional `actions`. Title: `text-2xl font-semibold tracking-tight`. Description: `text-muted-foreground text-sm`.

### Settings

```tsx
import { PageHeader, SETTINGS_PAGE_CLASS } from '../components/patterns/page-header';
import { SettingsCard } from '../components/patterns/settings-card';

<div className={SETTINGS_PAGE_CLASS}>
  <PageHeader title={copy.general.title} />
  <SettingsCard title="…" lead="…" footer={hint} action={<Button type="submit">Save</Button>}>
    …
  </SettingsCard>
</div>
```

Поля — `SETTINGS_FORM_FIELD_CLASS` (`max-w-[300px]`). Save живёт в футере карточки (`min-h-[57px] border-t`) и выключен, пока форма pristine.

### Resource

Нет отдельного компонента `Resource` / `OperationalList` — страница сама собирает слоты.

```tsx
import { OperationalToolbar } from '../components/patterns/operational-toolbar';
import {
  OPERATIONAL_LIST_PAGE_CLASS,
  PageHeader,
} from '../components/patterns/page-header';

<div className={OPERATIONAL_LIST_PAGE_CLASS}>
  <PageHeader title={copy.apiKeys.title} />
  <OperationalToolbar
    search={<Input type="search" className="ps-9" placeholder={copy.common.searchPlaceholder} />}
    filters={/* Select, optional */}
    actions={<Button type="button">{copy.apiKeys.create}</Button>}
  />
  {/* DataRegion */}
</div>
```

`OperationalToolbar`: только слоты `search` / `filters` / `actions`. Search — left region (`sm:max-w-xs`); иконка Search уже в toolbar — у `Input` всегда `className="ps-9"`. Filters — рядом с search. Actions — right (`sm:ms-auto`). Mobile: колонка `flex-col gap-3 sm:flex-row sm:items-center`. Toolbar не владеет данными, loading, empty, pagination, counts, tabs, bulk actions.

DataRegion — состояния на странице, не в toolbar:

| Состояние | Как в эталоне |
|-----------|----------------|
| loading | `min-h-[280px]` bordered box + `role="status"` |
| empty | `Empty` с `min-h-[280px]`, CTA внутри |
| success | `Table` в `rounded-md border` |
| error | `toast.error` (sonner) |

Фильтр без совпадений — строка в таблице (`noFilterMatch`), не второй Empty на всю страницу.

Мутации (создать / пригласить / отозвать / удалить) → `Dialog` из `ui/dialog`. Копирайт диалогов и тостов — `copy.ts`. Тосты: `sonner`, не новый toast-пакет.

### Auth

`AuthLayout` + иерархия полей + валидация + form feedback. Пароль — `PasswordInput` из `patterns/password-input.tsx`. Эталоны: `SignInPage`, `RegisterPage`, `ResetPasswordPage`.

### Calm entry

`PageHeader` + `Card variant="outline"`. Эталон: `WorkspaceEntryPage`. Не четвёртый рецепт Layer 4.
