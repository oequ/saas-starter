---
name: shadcn-ui
description: >-
  Compose Gorecore React UI from existing shadcn primitives and zinc/oklch
  tokens. Use when creating or editing pages, forms, dialogs, buttons, layout,
  Tailwind, TSX in apps/web, or when adding a shadcn component.
---

# Gorecore shadcn UI

## Before writing TSX

1. List `apps/web/src/components/ui/*.tsx`. That is the primitive catalog.
2. Read [DESIGN.md](../../../DESIGN.md) Layer 4 Screen Recipes. Pick a recipe, do not invent layout.
3. Start from the canonical example named there.
4. Preserve existing primitives and tokens (zinc, `--radius`, Button/Input sizes).

**Determine screen recipe**

| If | Recipe |
|----|--------|
| List of records (members, API keys, sessions, webhooks, endpoints, logs) | **Resource** |
| Settings section (general, profile, usage, security) | **Settings** |
| Sign-in, register, reset | **Auth** |
| Standalone object route | **Detail** (reserved — do not fake with in-page Tabs) |
| First workspace | **Calm entry** (variant; not a fourth Layer 4 recipe) |
| Billing / paywall | Calm (not Resource) |

Follow composition, spacing classes, and canon phrasing in DESIGN.md. Do not duplicate them here.

Strings live in `apps/web/src/copy.ts`. Mutations → `Dialog`. Do not add files under `components/ui/` for one page.

## Add a missing primitive

From repo, working directory **`apps/web`**:

```bash
npx shadcn@latest add <name>
```

If shadcn MCP is connected: `search_items_in_registries` → `get_item_examples_from_registries` → `get_add_command_for_items`, then run that command in `apps/web`.

After add: convert `@/` imports to **relative** paths (`../../lib/utils`). Do not leave `@/components`. Restyle classes to match existing files in `apps/web/src/components/ui/` and patterns in `patterns/`. Do not paste stock shadcn from model memory.

## Compose

Import patterns from `apps/web/src/components/patterns/` (`PageHeader`, `SETTINGS_PAGE_CLASS`, `OPERATIONAL_LIST_PAGE_CLASS`, `OperationalToolbar`, `SettingsCard`, `PasswordInput`). Primitives from `ui/`. `Label` already has `mb-1.5 block` in `ui/label.tsx`. Horizontal label+link: `className="mb-0"`. Button sizes: `default` `xs` `sm` `lg` `icon` `icon-xs` `icon-sm` `icon-lg`.

Tokens: `bg-background`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `border-border`. Never `#hex` / `bg-blue-600` in product TSX.
