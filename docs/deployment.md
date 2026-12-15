# Deployment & Operations Guide (`deployment.md`)

## 1. Hosting & Database Architecture
- **Frontend + API Hosting:** Vercel (Next.js App Router on Fluid Compute Node.js runtime).
- **Database:** Managed PostgreSQL (Neon or Supabase) with SSL enabled.
- **Local Development Option:** Docker Compose PostgreSQL 16 (or local PostgreSQL 18) + `.env`.

## 2. Environment Variables (`.env.example`)
Only placeholder keys are committed in `.env.example`:
```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/hims_db?sslmode=require"
AUTH_SECRET="replace-with-32-plus-char-random-secret"
NODE_ENV="development"
```

## 3. Build & Migration Workflow
1. Install dependencies: `npm install`
2. Generate Prisma Client: `npx prisma generate`
3. Apply migrations locally: `npx prisma migrate dev`
4. Apply migrations in production: `npx prisma migrate deploy`
5. Seed synthetic demo data (idempotent): `npx prisma db seed`
6. Build & start check: `npm run build`

## 4. Production Deployment Steps (Vercel + Neon PostgreSQL)
- **Live URL:** `https://codeshape-hims.vercel.app`
- **Vercel Project:** `codeshape-hims` (`prj_yOsMlAObua1gq1rZUIQXHo8qU3sP`)
- **Neon Project:** `raspy-fire-63347580` (`org-cool-math-22842833`)

Deployment workflow:
1. Provision Neon PostgreSQL (`raspy-fire-63347580`) and pull `DATABASE_URL` locally via `neon init` (never commit `.env`).
2. Push repository to GitHub (`HarshkumarG007/HIMSS`), verifying `.env*` is gitignored (`!.env.example` preserved).
3. Link GitHub repo to Vercel (`codeshape-hims`) and configure `DATABASE_URL` (Secret) and `AUTH_SECRET` for `Production` and `Preview`.
4. Run `npx prisma migrate deploy` and `npx prisma db seed` against Neon PostgreSQL.
5. Verify live deployment:
   - `GET https://codeshape-hims.vercel.app/api/health` returns `200` with `{ status: "ok", db: "connected" }`.
   - `BASE_URL=https://codeshape-hims.vercel.app npm run verify:e2e` passes all 8 clinical workflow steps, RBAC checks, conflict guards, and audited Admin discharge override.

## 5. Rollback Procedure
- Vercel provides instant deployment promotion/rollback to the previous immutable build via Vercel Dashboard or `vercel rollback`.
- Schema migrations are strictly additive/forward-only during the 48-hour cycle; if a migration fails before app rollout, restore pre-deploy snapshot or apply a corrective forward migration.
