# Development Roadmap (`task.md`)

**Author:** Harsh Kumar Gupta (`HarshkumarG007`) — HIMSS Portal

## PHASE 1 — PROJECT UNDERSTANDING
- [x] Inspect project baseline & architecture goals — `Completed`
- [x] Review dependencies and local toolchain — `Completed`
- [x] Audit documentation — `Completed`
- [x] Identify existing functionality — `Completed`
- [x] Identify technical risks — `Completed`

## PHASE 2 — REQUIREMENTS AND WORKFLOWS
- [x] Analyze clinical & operational requirements (`PRD.md`) — `Completed`
- [x] Define user roles (`ADMIN`, `RECEPTION`, `DOCTOR`) — `Completed`
- [x] Define patient journey — `Completed`
- [x] Define appointment workflow — `Completed`
- [x] Define consultation workflow — `Completed`
- [x] Define admission workflow — `Completed`
- [x] Define billing workflow — `Completed`
- [x] Define discharge workflow — `Completed`

## PHASE 3 — ARCHITECTURE AND DATABASE
- [x] Finalize technology stack (`Next.js + TypeScript + Tailwind + Prisma + PostgreSQL + npm`) — `Completed`
- [x] Design database schema (`database.md`) — `Completed`
- [x] Define relationships & partial unique indexes — `Completed`
- [x] Define API structure (`api.md`) — `Completed`
- [x] Define authentication & role permissions (`security.md`) — `Completed`
- [x] Define business rules (`rules.md`, `decisions.md`) — `Completed`

## PHASE 4 — UI/UX DESIGN
- [x] Design UI system & layout (`design.md`) — `Completed`
- [x] Design dashboard & navigation — `Completed`
- [x] Design patient registration & patient records — `Completed`
- [x] Design appointments & doctor consultation — `Completed`
- [x] Design admission & ward/bed management — `Completed`
- [x] Design billing, payments & discharge — `Completed`
- [x] Design responsive layouts — `Completed`

## PHASE 5 — PROJECT FOUNDATION
- [x] Initialize Git repository, `.gitignore`, and `origin` remote — `Completed`
- [x] Initialize Next.js + TypeScript + Tailwind CSS project via `npm` — `Completed`
- [x] Create `.env.example` and `docker-compose.yml` — `Completed`
- [x] Configure `.env` & verify live PostgreSQL connection (`prisma migrate deploy && prisma db seed`) — `Completed` (Neon Postgres `raspy-fire-63347580`)
- [x] Implement Prisma schema, SQL migration (with partial unique indexes), Prisma Client & `seed.ts` — `Completed`
- [x] Configure authentication (`bcryptjs` + `jose` cookie), `proxy.ts` & RBAC guards — `Completed`
- [x] Configure API error handling & Zod validation — `Completed`
- [x] Configure testing (`vitest`), `/api/health`, `/api/auth/*`, and `/login` shell — `Completed`

## PHASE 6 — CORE DEVELOPMENT
- [x] Implement authentication & role-aware app shell (`AppShell`, `Login`, `Logout`) — `Completed`
- [x] Implement user management (`ADMIN` API & `/users` UI) — `Completed`
- [x] Implement patient management, UHID generation & profile timeline (`/patients`, `/patients/[id]`) — `Completed`
- [x] Implement doctor management (`/doctors`) — `Completed`
- [x] Implement appointments & slot conflict guard (`/appointments`) — `Completed`
- [x] Implement consultations & prescriptions (`/consultations`) — `Completed`
- [x] Implement wards, beds & IPD admissions with transaction-safe allocation (`/wards`, `/admissions`) — `Completed`
- [x] Implement billing (integer paise) & payment tracking (`/billing`, `/billing/[id]`) — `Completed`
- [x] Implement discharge validation (dues block / audited Admin override) & bed release (`/discharges`) — `Completed`
- [x] Implement live dashboard, searchable/filterable report & audit logs (`/dashboard`, `/reports`, `/audit-logs`) — `Completed`

## PHASE 7 — INTEGRATION
- [x] Connect frontend forms/tables to REST APIs — `Completed`
- [x] Verify end-to-end 8-step workflow against live PostgreSQL instance (`npm run verify:e2e`) — `Completed`
- [x] Verify business rules & RBAC state transitions via automated service/API tests — `Completed`

## PHASE 8 — TESTING
- [x] Unit tests (UHID, billing math, decimal parsing, IST helpers, DB safety guards, permission matrix, Zod validation, password/JWT/RBAC helpers) — `Completed`
- [x] Service/API integration, security & concurrency tests (route-scan auth audit, `no-store` headers, `.strict()` unknown-key blocking, zero `passwordHash` leaks, `Bill -> Admission -> Bed` row locks, race-condition bed/payment/slot tests, rollback integrity) — `Completed`
- [x] Database & billing invariant script (`npm run verify:invariants`) — `Completed`
- [x] Guarded seed/demo reset helper (`prisma/seed-data.ts`, `src/lib/db-safety.ts`, `scripts/reset-demo.ts`) — `Completed`
- [ ] Browser UI & responsive E2E smoke test — `Not started` (live HTTP E2E against PostgreSQL passed; Chrome remote debugging needed for automated browser check)
- [x] Author portfolio-grade `README.md`, ASCII architecture, Mermaid workflows, and ADR journal — `Completed`
- [x] Live walkthrough guide & verification checklist ([submission.md](submission.md)) — `Completed`
- [x] Additive SQL `CHECK` constraints migration (`20261216000000_financial_check_constraints`), security HTTP headers (`next.config.ts`), and Batch C clinical UX upgrades (`BedPickerBoard`, `JourneyRail`, accessible `StatusBadge` icons, `LoadingSkeleton`, Escape/confirmation & override counter) — `Completed`
- [x] Stage D security, privacy, concurrency, & governance remediation (`ca2a423` doctor isolation `R-01`; `fa63d00` `NOWAIT` bed concurrency & `422` discount & phone norm `R-10..R-12`; `67ad5fd` `sessionVersion` revocation, login rate-limit `429`, `AuditLog` immutability trigger, `Sec-Fetch-Site`/CSP, `zod@4.6.7`, a11y labels/skeletons, `.github/workflows/ci.yml`) verified against isolated Neon `audit-staging` (`13/13` checks passing) and `11` Vitest files (`68/68` tests) — `Completed`

## PHASE 9 — DEPLOYMENT
- [x] Create & rename Vercel project (`himss-portal`) linked to `HarshkumarG007/HIMSS` & configure `AUTH_SECRET` — `Completed`
- [x] Provision & link Neon PostgreSQL (`raspy-fire-63347580`), apply `prisma migrate deploy` & `prisma db seed` — `Completed`
- [x] Sync Neon `DATABASE_URL` to Vercel (`Production` & `Preview` Secret) & deploy (`dpl_8FfjC8d693Kx5Pyht8RaTTwtTEpQ`) — `Completed`
- [x] Verify live `/api/health` (`200 OK`, `db: "connected"`) and `/login` (`200`) on `https://himss-portal.vercel.app` — `Completed`
- [x] Verify complete 8-step patient journey + security/override on `https://himss-portal.vercel.app` (`npm run verify:e2e`) — `Completed`

## PHASE 10 — PORTFOLIO POLISH & LAUNCH
- [x] Push clean GitHub repository (`https://github.com/HarshkumarG007/HIMSS`) — `Completed`
- [x] Finalize `README.md` with architecture diagrams, ADR journal, setup & demo credentials — `Completed`
- [x] Finalize API documentation (`docs/api.md`, `docs/openapi.yaml`, `docs/postman_collection.json`) — `Completed`
- [ ] Capture walkthrough recording / screenshots — `Not started`
