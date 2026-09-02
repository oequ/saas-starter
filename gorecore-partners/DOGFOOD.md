# Dogfood findings (Agent 2)

Friction against Core is recorded here. Doctor findings are not disabled to make the gate green.

| Id | Finding | Action |
| --- | --- | --- |
| **DG-001** | This Cloud Agent workspace is `github.com/oequ/saas-starter` (Angular Nx), not a private GitVerse `gorecore-partners` repo. | Nested package `gorecore-partners/`. Do not treat it as a Core product feature. |
| **DG-002** | Core `OrgPort` / `AuthPort` import `rxjs`. Ports-pure in Core only bans `@angular/` / `InjectionToken`. | Partners ports drop rxjs. Local `check:ports-pure` also bans `rxjs`. |
| **DG-003** | No `0000_core.sql` in this starter. Closest org/RLS convention is `supabase/migrations/0001_init_orgs.sql`. | Snapshot that file. Partners schema is `partner.*`, not `public.organizations`. |
| **DG-004** | Frozen `CustomerRegistered` has no referral cookie. Attribution needs a touch key. | Mock payload may include `referralCode` / `visitorKey`. Integration Iter must extend the real event. |
| **DG-005** | Copying Radix + Tailwind into a nested app would couple partners to Core UI runtime. | Tokens copied; semantic HTML + CSS. Not a silent DS downgrade in Core. |
| **DG-006** | Nested `npm install` would duplicate Vite/React. | Scripts call parent `node_modules/.bin/*`. Recorded, not hidden. |
| **DG-007** | SQL financial RPCs are stubs (`RAISE`) because v1 tests run without Docker/Postgres. | Contract (REVOKE, UNIQUE, RLS, XOR) is still shipped. Engine is the executable spec. Doctor flags this explicitly; it does not skip the SQL file checks. |
| **DG-008** | Early Doctor scanned any `YooKassa` substring, including “never talks to YooKassa” comments. | Detector now matches payment SDK **imports** only. Invariant prose stays. |

## Not findings

- Doctor requiring `CORE_BASELINE.md` SHA to match `git rev-parse HEAD` at snapshot time is intentional.
- Partner INN on **admin** screens is partner legal data, not customer PII (P-008).
