# HIMSS 2.0 — Intelligent OPD Waitlist Operations Manual

**UI Route:** `/waitlist` (`WaitlistConsole`)  
**API Endpoints:** `GET/POST /api/waitlist`, `POST /api/waitlist/offer`, `POST /api/waitlist/[id]/accept`, `POST /api/waitlist/expire`, `POST /api/waitlist/[id]/cancel`  
**Decision:** `ADR-031` · **Status:** Development baseline.

---

## 1. Purpose & Architecture
When a slot fills up, Reception or Admin can place patients on a structured per-department, per-date waitlist instead of maintaining informal paper lists. Rather than creating a parallel booking engine, accepting a waitlist offer **delegates atomically to `issueTokenForSlot`**, reusing every quota, slot-lock, appointment, queue-token, and audit-chain invariant of Slice B.

- **Permission:** `waitlist:manage` (`ADMIN`, `RECEPTION`; **`DOCTOR` denied `403`** and link hidden from `DOCTOR` navigation).
- **Merged Patient Guard:** Enrolling a merged source record fails with `409 PATIENT_MERGED`.
- **Idempotency:** Optional `idempotencyKey` is unique per facility (`Waitlist_fac_idem_key`).

## 2. State Machine & Offer Priority
Statuses (`WaitlistStatus`): `ACTIVE` → `OFFERED` → `ACCEPTED` | `EXPIRED` | `CANCELLED`.

1. **Enroll (`POST /api/waitlist`):** Creates an `ACTIVE` entry specifying `departmentId`, optional `doctorId`, `patientId`, `visitType` (`NEW` | `FOLLOW_UP`), and `preferredDateLocal` (`YYYY-MM-DD`, checked by `Waitlist_date_format`).
2. **Offer Vacancy (`POST /api/waitlist/offer`):**
   - Locks the target `SlotInstance` (`FOR UPDATE`), verifies `status = OPEN` and remaining capacity (`used < effectiveCapacity`; otherwise `409 SLOT_FULL`).
   - Selects the highest-priority matching `ACTIVE` entry: **`FOLLOW_UP` prioritized ahead of `NEW`**, then FIFO (`createdAt ASC`).
   - Generates a random `192`-bit opaque `offerCodeOnce` stored solely as SHA-256 (`offerTokenHash`, unique).
   - Sets `status = OFFERED`, `offeredSlotId`, and `offerExpiresAt = now() + ttlMinutes` (`5–240`, default `30`, checked by `Waitlist_offer_expiry`).
   - Enqueues notification via the pluggable `NotificationProvider` (`DemoNoOpNotificationProvider` in dev — no real SMS sent yet).
3. **Accept Offer (`POST /api/waitlist/[id]/accept`):**
   - Locks `WaitlistEntry` (`FOR UPDATE`), confirms `OFFERED` and unexpired (auto-transitioning to `EXPIRED` with `409 WAITLIST_OFFER_EXPIRED` if past deadline).
   - Calls `issueTokenForSlot` (locks `SlotInstance` → `QueueSession` → `Appointment` → `QueueToken`). If two different `OFFERED` entries race for the last seat (`effectiveCapacity = 1`), exactly **one** wins and the other fails with **`409 SLOT_FULL`** (zero oversell).
   - Finalizes via compare-and-set (`updateMany` where `status = 'OFFERED'`) so duplicate concurrent clicks on the same entry never double-log `WAITLIST_ACCEPTED`.
4. **Expire Sweep (`POST /api/waitlist/expire`):** Batch-transitions overdue `OFFERED` rows to `EXPIRED`, clearing `offeredSlotId` and `offerTokenHash`, and logs `WAITLIST_OFFERS_EXPIRED_BATCH`.
5. **Cancel (`POST /api/waitlist/[id]/cancel`):** Transitions non-finalized entries (`ACTIVE`, `OFFERED`, or `EXPIRED`) to `CANCELLED`; rejects already-`ACCEPTED` or already-`CANCELLED` rows with `409 WAITLIST_ALREADY_FINALIZED`.

## 3. Automated Expiry, Delivery Idempotency & Monitoring (Phase 17.1)
- **Scheduled Cron Endpoint:** `GET` / `POST /api/cron/waitlist-expire` requires `Authorization: Bearer <CRON_SECRET>` (`timingSafeEqual`; fails closed `503` if `CRON_SECRET` is unset or `< 16` chars, `401` on invalid token, ignoring staff cookies). Iterates active facilities via the narrow `SECURITY DEFINER` RPC `public.list_active_facility_contexts()`.
  - `vercel.json` is intentionally not committed yet because Hobby-plan deployments reject sub-daily crons; wire Vercel Pro (`*/5 * * * *`) or an external scheduler (e.g., GitHub Actions / QStash / Cloudflare Cron) once staging is provisioned.
- **Idempotency, Retry/Backoff & Dead-Letter:** `runWaitlistExpirySweep` locks each overdue row via `FOR UPDATE SKIP LOCKED`, transitions `OFFERED → EXPIRED`, and clears `offeredSlotId`/`offerTokenHash`/`nextRetryAt`. Row-level failures increment `expireAttempts` with exponential backoff (`30s * 2^(n-1)`, capped at `15m`) and dead-letter at `5` attempts (`deadLetteredAt`, `WAITLIST_EXPIRE_DEAD_LETTER` in `AuditLog`). Capacity release **never** depends on SMS delivery success.
- **Claim-First Notification Tracking (`NotificationDelivery`):** `dispatchIdempotentWaitlistNotification` atomically inserts a `PENDING` row keyed by `(facilityId, idempotencyKey)` via `INSERT ... ON CONFLICT DO NOTHING RETURNING "id"` **before** invoking `provider.enqueue`, then transitions via CAS (`WHERE status = 'PENDING'`). `NotifDeliv_state_timestamps` enforces valid `sentAt`/`deadLetteredAt` state combinations. End-to-end exactly-once SMS delivery still requires forwarding `idempotencyKey` to a real provider and reconciling any `PENDING` row stranded by a mid-call crash.
- **Health Endpoint & Console:** `GET /api/waitlist/health` (`waitlist:manage`) returns `overdueUnprocessedOffers`, `retryScheduledOffers`, `deadLetteredOffers`, `oldestOverdueAt`, and `notificationCounts` (`PENDING`/`SENT`/`FAILED`/`DEAD_LETTER`/`DEMO_NOOP`).
- **SMS / WhatsApp Delivery Pending:** Until a paid TRAI-DLT SMS/WhatsApp provider replaces `DemoNoOpNotificationProvider`, Reception must verbally confirm offers with patients by phone before accepting.
- **Unlinked Partial Acceptance:** Because `acceptWaitlistOffer` executes `issueTokenForSlot` before the `updateMany` finalization transaction, a transient drop right after `issueTokenForSlot` commits can leave a valid issued token while the entry remains `OFFERED`. Retrying `POST /api/waitlist/[id]/accept` with the same idempotency key replays `issueTokenForSlot` cleanly and completes finalization without issuing a duplicate token.
