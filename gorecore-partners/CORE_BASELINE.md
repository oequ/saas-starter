# Core baseline (gorecore-partners)

This package is a **standalone Dogfood 2A snapshot**. It does not import sibling commerce
or mutate public Core (`libs/*`, `apps/web`, `apps/demo`).

| Field | Value |
| --- | --- |
| Source | `github.com/oequ/saas-starter` (this workspace; GitVerse `gorecore/saas-starter` is not mounted) |
| SHA | `772fc49ec8cfb5382c4289ef329a0971475be7be` |
| snapshot_at | `2026-09-02T00:00:00Z` |
| Subject | Merge pull request #75 from oequ/feat/web-react-shadcn-ds |

## Copied

- **Auth / org model:** tenant = organization, membership table, member-only SELECT RLS. Snapshot file: [`core-snapshot/0001_init_orgs.sql`](./core-snapshot/0001_init_orgs.sql).
- **Ports style:** TypeScript interfaces at the edge of the domain; features do not import adapters or payment SDKs. Trimmed copies: [`src/ports/org.port.ts`](./src/ports/org.port.ts), [`src/ports/auth.port.ts`](./src/ports/auth.port.ts).
- **Layer 4:** UI talks to `PartnerPort` / `CommerceEventConsumer` only.
- **UI tokens:** oklch zinc palette, radius `0.625rem`, system font stack from `apps/web-react/src/styles.css` → [`src/copied/ui-tokens.css`](./src/copied/ui-tokens.css).
- **Detector pattern:** Core `scripts/check-ports-pure.mjs` → [`scripts/check-ports-pure.mjs`](./scripts/check-ports-pure.mjs) scoped to `src/ports`.
- **Privilege layer vs RLS:** GRANT SELECT is not authorization; RLS filters rows (same idea as `0001_init_orgs.sql`).

## Removed

- Angular DI, `InjectionToken`, NgModules, Spartan helm.
- `rxjs` on ports (`OrgPort.organizations$` / `AuthPort.session$`).
- Stripe billing, Edge Functions, Nx project graph for this package.
- Public partner signup, YooKassa, commerce database access.
- Runtime import of `libs/*` or any sibling repo.

## Overrides

- **Executable spec** is the in-memory TypeScript `PartnerEngine`. SQL under `supabase/migrations` is the persistence/RLS contract for a later Integration Iter (no Docker required for `test:partners`).
- **Event cookie gap:** frozen `CustomerRegistered` has no `referralCode`. Mock payload may carry `referralCode` / `visitorKey` until commerce emits them (DG-004).
- **UI runtime:** CSS tokens copied; Radix + Tailwind not vendored (DG-005).
- **Toolchain:** Vite / Vitest / React binaries come from the parent workspace `node_modules` (DG-006).
- **Workspace:** this folder lives inside the public starter because the private `gorecore-partners` GitVerse repo is not available on this agent VM (DG-001).

## Gate (do not silently disable)

From `gorecore-partners/`:

```bash
npm run gate
```

Runs `doctor`, `check:ports-pure`, `build`, `test:partners`.
