---
name: web-react-shadcn
description: >-
  Compose the React shell (apps/web-react) from existing shadcn primitives and
  zinc/oklch tokens. Use when creating or editing web-react pages, forms,
  buttons, dialogs, Tailwind, TSX, or adding a shadcn component. Never invent
  primitives; add via shadcn CLI.
---

# web-react shadcn UI

## Before writing TSX

1. List `apps/web-react/src/components/ui/*.tsx` — that is the catalog.
2. Read `apps/web-react/DESIGN.md` for tokens and bans.
3. Reuse a primitive. If it does not exist, add from the registry. Do not create a new primitive by hand.

## Add a missing primitive

Working directory **`apps/web-react`**:

```bash
npx shadcn@latest add <name>
```

If shadcn MCP is connected: `search_items_in_registries` → `get_add_command_for_items`, run the command in `apps/web-react`.

After add: convert every `@/` import to a **relative** path. Nx `@nx/enforce-module-boundaries` rejects `@/` inside the app.

## Compose

```tsx
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
```

Use `Button` `variant` / `size`. Semantic color classes only. No `#hex`, no `bg-blue-600`.

## Forbidden

- Hand-rolled `<button>`, `<input>`, custom dialog overlay
- `@spartan-ng/helm/*`, `@spartan-ng/mcp`, Angular `libs/ui`
- New icon or toast package
- Copy-pasting shadcn source from model memory into `ui/`
