# HIMSS 2.0 — Slice D Patient Access Operations Manual

**Routes:** `/kiosk` · `/book` · `/queue/[code]` · `/display/[facilityCode]`  
**Branch:** `feat/himss-2-clinical-foundation` · **Policy:** `ADR-030` · **Status:** Development-verified on `himss2-dev` (not yet cleared for real patient PHI).

---

## 1. Wall-Mounted Hospital Kiosk (`/kiosk`)
- **Pairing:** An `ADMIN` opens `/queue` → **Kiosk Devices**, registers a device (`deviceCode`, `label`, optional `departmentId`), and copies the **one-time plaintext token**. On the kiosk tablet, open `/kiosk` and paste the token into **Pair Hospital Kiosk Device**.
- **Credential Isolation:** Stored solely in `sessionStorage` (`himss_kiosk_device_token`), hashed with SHA-256 in PostgreSQL (`KioskDevice.tokenHash`). Staff cookies are never read or accepted on `/api/kiosk/*` (unit-verified `401` even with an active `ADMIN` session).
- **Revocation:** Revoke immediately from `/queue` → **Kiosk Devices** (`active = false`, `revokedAt = now()`). Every subsequent request fails closed with `401`.
- **Privacy & Idle Reset:** Form PII (`fullName`, `phone`) is cleared immediately once the token slip renders. A `60s` inactivity countdown clears state and runs `history.replaceState(null, "", "/kiosk")`.
- **Printing & Fallback:** Clicking **Print Token Slip** uses `@media print` `.thermal-receipt` rules (`78mm` thermal-friendly, zero inline styles). If a printer or network fails, use the manual slip workflow in [DOWNTIME_PROCEDURE.md](../infrastructure/DOWNTIME_PROCEDURE.md) — never issue uncoordinated offline token numbers.

## 2. Remote Guest Booking (`/book`)
- **Flow:** Select Hospital Code (`MAIN` default) → Date → Department / Doctor → Open Slot → Details (`NEW` / `FOLLOW_UP`) → Demo OTP verification → Confirmation with local inline SVG QR & `/queue/[code]` link.
- **Reservation vs Physical Queue:** Remote bookings remain **`ISSUED`** (`Appointment.status = BOOKED`) and do **not** enter the physical `WAITING` queue until checked in at Reception (`/queue`) or a Lobby Kiosk (`/kiosk`).
- **Demo Verification Guard:** `DemoStubVerificationProvider` (`000000`) is **disabled by default when `NODE_ENV=production`** unless `ENABLE_DEMO_VERIFICATION=true` is explicitly configured. Before real hospital rollout, replace it in [verification-provider.ts](../../src/lib/verification-provider.ts) with a TRAI-DLT-compliant SMS/OTP provider.
- **Safe Patient Matching:** Exact `(canonicalName, canonicalPhone)` links silently without returning any clinical record. Same phone with a different name never auto-merges; it records `SELF_SERVICE_DUPLICATE_FLAGGED` in `AuditLog` and returns `409 STAFF_VERIFICATION_REQUIRED`.
- **Abuse Controls:** Honeypot (`sr-only`), PostgreSQL-backed IP/phone rate limits (`LoginAttempt` bucket), and per-phone active guest booking caps (`PriorityPolicy.maxActiveGuestBookingsPerPhone`, default `2`).

## 3. Live Patient Token Tracker (`/queue/[code]`)
- Accessed via a `192`-bit random opaque code stored only as SHA-256 (`QueueToken.accessCodeHash`), expiring `slot.endAt + 24h` (`accessCodeExpiresAt`) or immediately on `accessCodeRevokedAt`.
- Emits zero patient name, phone, UHID, or medical history. Supports self-cancellation (`POST /api/public/queue/[code]/cancel`) with exact-once quota release and visibility-aware `ETag`/`304` polling (`4s` active, paused when hidden).

## 4. Waiting-Room TV Display (`/display/[facilityCode]`)
- High-contrast public display board showing `Now Serving`, `Next`, Doctor, Department, Room, Delay badge, and Admin-editable facility announcement (`PATCH /api/scheduling/announcement`).
- Uses `Cache-Control: public, s-maxage=2, stale-while-revalidate=5` + `ETag`/`304` polling. Token numbers only — zero patient-identifying information.

## 5. Localization & Pre-Pilot Gaps
- Centralized dictionary in [patient-access.ts](../../src/lib/i18n/patient-access.ts) (`en` + `hi`; extensible to `bho`, `bn`, `mr`, `ta`). **Hindi strings are draft evaluation translations and require native-speaker and clinician sign-off before clinical use.**
- **Production-Readiness Gaps Still Open:** TRAI-DLT SMS gateway integration, Cloudflare Turnstile/CAPTCHA on `/book`, real thermal-printer hardware QA, physical kiosk lockdown/MDM browser policy, screen-reader QA (NVDA/VoiceOver/TalkBack), and clinician sign-off on [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md).
