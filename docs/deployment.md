# Deployment & Operations Guide (`deployment.md`)

## 1. Hosting & Database Architecture
- **Frontend + API Hosting:** Vercel (Next.js App Router on Fluid Compute Node.js runtime).
- **Database:** Managed PostgreSQL (Neon or Supabase) with SSL enabled.
- **Local Development Option:** Docker Compose PostgreSQL 16 (or local PostgreSQL 18) + `.env`.

## 2. Environment Variables (`.env.example`)
Only placeholder keys are committed in `.env.example`:
```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/hims_db?sslmode=require"
DIRECT_URL="postgresql://USER:PASSWORD@HOST:5432/hims_db?sslmode=require"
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

## 4. Production Deployment Steps (Vercel + Managed PostgreSQL)
1. Provision managed PostgreSQL database (Neon/Supabase) and copy `DATABASE_URL` / `DIRECT_URL`.
2. Push repository to GitHub (verifying `.env` is gitignored and zero secrets exist in Git history).
3. Import GitHub repo into Vercel (or deploy via Vercel CLI).
4. Configure Environment Variables in Vercel (`DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `NODE_ENV=production`).
5. Run `npx prisma migrate deploy` and `npx prisma db seed` against the production database.
6. Verify live deployment:
   - `GET /api/health` returns `200` with `{ status: "ok", db: "connected" }`.
   - Log in with seeded Admin, Reception, and Doctor credentials.
   - Execute and verify the full 8-step patient workflow on the live URL.

## 5. Rollback Procedure
- Vercel provides instant deployment promotion/rollback to the previous immutable build via Vercel Dashboard or `vercel rollback`.
- Schema migrations are strictly additive/forward-only during the 48-hour cycle; if a migration fails before app rollout, restore pre-deploy snapshot or apply a corrective forward migration.
