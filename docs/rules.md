# Development Rules & Coding Standards (`rules.md`)

Every contributor working on HIMSS Portal must follow these engineering conventions.

## 1. General Principles
- **Inspect Before Modifying:** Read target files and related docs (`architecture.md`, `database.md`, `api.md`) before changing code.
- **One Task at a Time:** Implement only the approved module/task, verify with tests, and update `task.md` and `memory.md`.
- **No Unnecessary Dependencies or Refactors:** Do not add heavy UI frameworks or rewrite working modules unless solving an identified bug or scope requirement.
- **No Real Clinical / Patient Data:** Use strictly synthetic demo names, phone numbers, and clinical records.

## 2. Naming & Folder Conventions
- **Files & Folders:** `kebab-case` for routes and file names (e.g., `patient-service.ts`, `uhid-generator.ts`), `PascalCase` for React components (`BedStatusBadge.tsx`), `camelCase` for variables/functions, `UPPER_SNAKE_CASE` for constants and Prisma enum values.
- **Separation of Layers:**
  - `src/app/api/**/route.ts`: Auth check, RBAC check, Zod validation, HTTP status mapping only. **Never** put raw business rules or multi-step Prisma transactions directly inside route handlers.
  - `src/services/*.ts`: Domain logic, Prisma queries, and `$transaction` boundaries.
  - `src/validators/*.ts`: Shared Zod schemas imported by both React forms and API routes.
  - `src/lib/*.ts`: Cross-cutting utilities (`prisma.ts`, `auth.ts`, `rbac.ts`, `errors.ts`, `money.ts`, `uhid.ts`, `ist.ts`, `rates.ts`).

## 3. API & Error Handling Standards
- All API responses use `Content-Type: application/json`.
- Success envelope: `{ data: ... }` (optionally with `meta: { total, page, limit }`).
- Error envelope: `{ error: { code: string, message: string, details?: Record<string, string[]> } }`.
- Status codes:
  - `200` OK, `201` Created
  - `400` Validation / Malformed JSON
  - `401` Unauthenticated or deactivated account
  - `403` Forbidden (authenticated role lacks permission)
  - `404` Resource not found
  - `409` Business state conflict (duplicate slot, occupied bed, unpaid discharge blocked)
  - `422` Semantic rule violation (e.g. overpayment, discount > subtotal)
  - `500` Internal error (never return stack traces, SQL errors, or secrets).

## 4. Database & Monetary Standards
- Use `prisma.$transaction` for any multi-table write or check-then-act workflow (UHID sequence, bed allocation, consultation + appointment completion, bill recalculation, discharge + bed release).
- **Never** trust client-supplied totals (`subtotal`, `tax`, `grandTotal`, `balance`, `total`). Always compute monetary values on the server from `quantity * unitPricePaise` and integer paise arithmetic.
- **Never** store or return `passwordHash` in API responses or logs. Always use explicit Prisma `select` on `User` queries.

## 5. Authentication & Authorization Rules
- **Never** rely on frontend route hiding or disabled buttons for security. Every API handler must invoke `requireAuth()` and `requireRole(...)`.
- Validate ownership/context where applicable (e.g., a `DOCTOR` opening/saving a consultation for an appointment must match the assigned doctor, or `ADMIN` must explicitly manage).

## 6. Validation, Logging & Testing Standards
- Validate all inputs on both client (form feedback) and server (Zod).
- Log only structured non-sensitive operational events (`method`, `path`, `status`, `errorCode`). Never log passwords, session tokens, or connection strings.
- Every new service or endpoint requires accompanying unit/integration tests in `tests/`. Never report tests as passing without executing them after the final edit.

## 7. Git & Environment Practices
- Commit meaningful, logical milestones (`feat(patients): ...`, `fix(discharge): ...`, `docs: ...`).
- Keep secrets in `.env` (gitignored); keep `.env.example` strictly placeholder-only.
- Preserve existing unrelated comments/docstrings and keep functions focused and readable.
