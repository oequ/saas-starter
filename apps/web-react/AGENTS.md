# React shell (`apps/web-react`)

Agent notes for this app only. Do not confuse with Angular `apps/web` / Spartan helm.

## Stack

- Vite + React, composition root via plain `new` (no Angular DI).
- Ports: `@oequ/ports` — Auth + Org only in this shell.
- Modes: `VITE_OEQU_PORTS=mock` (default) or `supabase`.
- Router: `react-router-dom` (BrowserRouter).

## Design system

- **React DS = shadcn/ui (Radix) + Angular oklch zinc tokens.** Contract: [`DESIGN.md`](./DESIGN.md).
- Tokens: [`src/styles.css`](./src/styles.css). Primitives: [`src/components/ui`](./src/components/ui) — **that folder is the catalog**. Do not invent Button/Input/Dialog.
- Config: [`components.json`](./components.json). Utils: [`src/lib/utils.ts`](./src/lib/utils.ts) (`cn`).
- **Not Spartan.** Do not use `@spartan-ng/helm/*`, `@spartan-ng/mcp`, or Angular `libs/ui`.
- Add components: from `apps/web-react` run `npx shadcn@latest add <name>` (Radix). After add, convert `@/` imports to **relative** paths — Nx `@nx/enforce-module-boundaries` rejects `@/` within the app.
- Keep tokens in sync with Angular `apps/web/src/styles.css`. Semantic classes only (`bg-primary`, `text-muted-foreground`); no `#hex` / `bg-blue-*` in TSX.

## Ports wiring

- Mock: [`src/ports/create-demo-ports.ts`](./src/ports/create-demo-ports.ts)
- Supabase: [`src/ports/create-web-ports.ts`](./src/ports/create-web-ports.ts) → `createWebPorts`
- Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_OEQU_PORTS=supabase`

## Routes

| Path | Page |
|------|------|
| `/auth/login` | Sign in |
| `/auth/register` | Sign up |
| `/auth/forgot-password` | Request reset email |
| `/auth/confirm-email` | OTP after signup (when confirmation is required) |
| `/onboarding` | Create first workspace |
| `/workspace` | Workspace home |
| `/workspace/settings/general` | Rename workspace |
| `/workspace/settings/members` | List / invite / remove |
| `/account/profile` | Display name |

## Run

```bash
npm run start:web-react
# Supabase:
# VITE_OEQU_PORTS=supabase VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… npm run start:web-react
```

Mock login: `demo@oequ.io` / `OequDemo2026!` (pre-filled in mock mode).

## Out of scope (for now)

Billing, api-keys, metrics, emails, integrations, reset-from-email-link, legal pages, dual-UI with Angular, full helm→shadcn inventory.
