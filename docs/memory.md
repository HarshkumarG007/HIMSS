# Persistent Project Context (`memory.md`)

## 1. Project Overview

- **Project:** HIMSS Portal (Hospital Information & Management System)
- **Author:** Harsh Kumar Gupta (`HarshkumarG007`)
- **Workspace:** `c:\Users\Lenovo\Downloads\HIMSS`

## 2. Current Development Phase & Status

- **Completed Phases:**
  - Phase 1: Project Inspection & Requirements Audit
  - Phase 2: Requirements & Workflows (`PRD.md`)
  - Phase 3: Architecture & Database (`architecture.md`, `database.md`, `api.md`, `security.md`, `decisions.md`)
  - Phase 4: UI/UX & Engineering Standards (`design.md`, `rules.md`, `testing.md`, `deployment.md`, `task.md`, `memory.md`)
  - Phase 5 (Code & Config Foundation): Git repo (`origin -> https://github.com/HarshkumarG007/HIMSS.git`), Next.js 16.5.1 + React 19.3.1 + Tailwind CSS 4.3.5 + Prisma 6.19.3 + Vitest 5.1.2 scaffolded, Prisma schema & initial SQL migration (`20261215000000_init`) with 3 partial unique indexes generated, synthetic `seed.ts` written, auth/RBAC/error/money/UHID utilities implemented.
  - Phase 6 (Core Development & UI/API Integration): Implemented all shared Zod validators (`src/validators/*`), all 9 transactional domain services (`src/services/*`), all 24 protected REST API route handlers (`src/app/api/**`), responsive role-aware shell (`AppShell.tsx`), and full UI pages (`/dashboard`, `/patients`, `/patients/[id]`, `/appointments`, `/consultations`, `/wards`, `/admissions`, `/billing`, `/billing/[id]`, `/discharges`, `/reports`, `/doctors`, `/users`, `/audit-logs`), plus `README.md`.
- **Optional Verification Items:**
  - Optionally enable Chrome remote debugging (`chrome://inspect/#remote-debugging`) to capture an automated browser UI/responsive verification pass and screenshots on `https://himss-portal.vercel.app`.
- **Implemented Code Modules:** Full-stack Auth/Users, Patients/Profile, Doctors, Appointments, Consultations/Prescriptions, Wards/Beds, IPD Admissions, Itemized Billing/Payments, Discharge/Bed Release, Dashboard/Reports, Audit Logs.

## 3. Key Technical & Database Decisions

- **Stack:** Next.js 16.5.1 (App Router) + TypeScript + Tailwind CSS 4 + Prisma 6.19.3 + PostgreSQL + `npm` (Node v22.17.0, npm 11.4.2 verified).
- **Monolith:** Single modular Next.js app with `src/services/*` business layer and `/api/*` REST route handlers.
- **Database Integrity:** PostgreSQL partial unique indexes for active bed allocation (`Admission(bedId) WHERE status='ADMITTED'`), active patient admission (`Admission(patientId) WHERE status='ADMITTED'`), and active appointment slots (`Appointment(doctorId, scheduledAt) WHERE status <> 'CANCELLED'`).
- **Billing Accuracy:** Integer paise for all money fields (`100 paise = ₹1.00`), basis points for tax, single-source-of-truth transactional recalculation.
- **Roles:** `ADMIN`, `RECEPTION`, and `DOCTOR` in MVP; `NURSE`, `BILLING`, and `LAB` deferred post-core workflow.
- **Discharge Policy:** Unpaid discharge blocked (`409`) by default; explicit `ADMIN` override allowed only with reason logged in `AuditLog`.
- **Windows Sandbox Build Note:** Turbopack hits `os error 5` (junction creation denied) in the Windows sandbox; `npm run build:webpack` (`next build --webpack`) succeeds cleanly locally, while default `npm run build` remains intact for Linux/Vercel deployments.

## 4. Environment Audit Notes & Known Constraints

- `pnpm -v` fails inside the Windows sandbox (`Access is denied` on `AppData\Local\pnpm\config\config.yaml`) -> using `npm` consistently.
- Host Windows PostgreSQL processes already occupy ports `5432` and `5433`, so `docker-compose.yml` maps the project's Docker PostgreSQL 16 container (`hims_postgres`) to `127.0.0.1:55432`.
- Automated Chrome DevTools browser verification requires Chrome running with remote debugging enabled (`chrome://inspect/#remote-debugging`).

## 5. Testing & Deployment Status

- **Testing:**
  - `npm run typecheck`, `npm run lint`, `npm test` (`5` files, `38/38` tests), and `npm run build:webpack` (`40` routes) all passing.
  - Added `Asia/Kolkata` IST helpers (`src/lib/ist.ts`), sample rate catalog (`src/lib/rates.ts`), central `ROLE_PERMISSIONS` matrix (`src/lib/rbac.ts`), same-origin CSRF check on mutating `/api/*` (`src/proxy.ts`), auto-bill creation inside `createAdmission()`, completed-consultation immutability lock, Reception clinical privacy redaction, non-cash payment reference requirement, `ADMIN`-only bed status edits + `AuditLog` coverage on bill/bed mutations, 30-min IST slot picker, 1-click Stay Bed Charge & Quick-Pick UI, and `scripts/check-invariants.ts`.
  - `npm run verify:invariants` passed against Neon PostgreSQL right after `npm run db:reset-demo` (`1` occupied bed == `1` active admission, `1` clean seeded bill verified; baseline restored cleanly to `4` patients, `4` doctors, `3` wards, `10` beds, `2` appointments, `1` admission, `1` bill).
- **Live Production E2E (`BASE_URL=https://himss-portal.vercel.app npm run verify:e2e`):** Passed all 8 clinical workflow steps + RBAC (`401`/`403`) + conflict (`409`) + audited Admin discharge override (`DISCHARGE_DUES_OVERRIDE` in `/api/audit-logs`) against live Vercel production + **Neon PostgreSQL (`raspy-fire-63347580`)**.
- **SSR & Protected Route Rendering:** Verified unauthenticated redirects (`307`) on all protected routes and authenticated `200 OK` rendering across all frontend routes.
- **Browser DevTools Walkthrough:** Blocked because Chrome remote debugging (`chrome://inspect/#remote-debugging`) is not enabled (`DevToolsActivePort` missing).
- **GitHub & Deployment:**
  - GitHub repository pushed at `https://github.com/HarshkumarG007/HIMSS` (`main`).
  - Neon project `raspy-fire-63347580` (`org-cool-math-22842833`) linked via `neon init` (`neon.ts`, `.env` populated, MCP configured), migrated (`20261215000000_init`), and seeded (`prisma/seed.ts`).
  - Installed all 8 Neon agent skills into `.agents/skills/` (`neon`, `neon-postgres`, `postgres-best-practices`, `neon-auth`, `neon-object-storage`, `neon-functions`, `neon-ai-gateway`, `neon-realtime`) from `https://neon.com/.well-known/agent-skills/` with SHA-256 verification and preserved `C:\Users\Lenovo\.gemini\config\mcp_config.json`.
  - Vercel project `himss-portal` (`prj_yOsMlAObua1gq1rZUIQXHo8qU3sP`) linked via `vercel link`, `DATABASE_URL` synced as a Secret (`Production` & `Preview`), and live deployment `READY` at `https://himss-portal.vercel.app`.
  - Prepared live walkthrough guide in `docs/submission.md`.
  - Added MIT `LICENSE` (`Copyright (c) 2026 Harsh Kumar Gupta`) and License reference in `README.md`.

## 6. Next Recommended Task

- Enable Chrome remote debugging (`chrome://inspect/#remote-debugging`) in Google Chrome and ask to run the live Browser UI & screenshot pass on `https://himss-portal.vercel.app`.
