# Design system (`apps/web-react`)

React DS = shadcn/ui (Radix) + Angular oklch zinc tokens. Do not invent primitives.

## Source of truth

| What | Where |
|------|--------|
| Tokens | `src/styles.css` (parity with `apps/web/src/styles.css`) |
| Primitives | `src/components/ui/` |
| Config | `components.json` (new-york, zinc, cssVariables) |
| `cn()` | `src/lib/utils.ts` |

Not Spartan. Not `@spartan-ng/helm`. Not Angular `libs/ui`.

## Primitives in repo

Check `src/components/ui/` before writing TSX. Typical set starts with `button` `card` `input` `label` `separator` — the folder is the catalog, not this list.

Missing → from **`apps/web-react`**: `npx shadcn@latest add <name>`. Then `@/` → relative. Do not author `ui/button.tsx` from memory.

## Tokens

Use `bg-background` `text-foreground` `bg-primary` `text-muted-foreground` `border-input` `bg-muted` `bg-accent` `bg-destructive` `ring-ring`. Radius: `rounded-md` / `rounded-lg`.

Forbidden in product TSX: `#hex`, `rgb()`, `oklch(...)` in className, `bg-blue-*`, `text-gray-*`.

## Compose

```tsx
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

<Button type="submit">Save</Button>
```

Not `<button className="bg-black text-white">`.
