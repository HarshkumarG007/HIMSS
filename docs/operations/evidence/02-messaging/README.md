# Gate 2 — Live TRAI-DLT SMS, WhatsApp Business & Cron Delivery Evidence

> **Hygiene & Cost Policy:** Zero live carrier credentials, real phone numbers, or patient PHI may be committed here. Store redacted carrier Delivery Reports (DLRs) and webhook logs in an access-controlled vault and record only **redacted summaries, SHA-256 digests, and ticket references** below. Strict **₹0 free-tier policy** remains active until a real hospital buyer provides a legal entity / DLT Principal Entity.

## 1. Required Metadata

| Field | Value |
|---|---|
| **Gate / Requirement ID** | `Gate 2 / MSG-DLT-WA-CRON` |
| **Named Owner** | Telecom / Vendor Ops + Product Lead (`HarshkumarG007`) |
| **Independent Reviewer** | `_Pending_` |
| **Draft Templates Reference** | [../05-residency-dpdp/dlt-whatsapp-dpdp-templates.md](../05-residency-dpdp/dlt-whatsapp-dpdp-templates.md) *(₹0 drafts — Legal/DPO/Telecom review required)* |
| **Target Code Revision** | Draft PR `#4` (`98ec0f0`, `E-H10` fail-closed prod notifier fixed; supersedes `fde536a` note in template doc) |
| **Current Verdict** | **`PENDING` / `BLOCKED`** *(live TRAI-DLT entity & Meta WhatsApp Business account pending buyer onboarding)* |

## 2. Acceptance Criteria

- [ ] `OTP_PROVIDER="TRAI_DLT"` configured and verified live using **buyer hospital** Principal Entity ID, Sender ID, and approved template IDs; confirm `DevOnlyStubVerificationProvider` returns `503` when unset in `NODE_ENV=production`.
- [ ] `getNotificationProvider()` confirmed failing closed in `NODE_ENV=production` when `SMS_DLT_*` / `WHATSAPP_*` are unset and `ALLOW_DEMO_NOTIFICATIONS` is unset/`false` (`E-H10` closed at `8ed9285`; verify live on staging).
- [ ] At least **1 redacted Indian carrier DLR** per SMS template (`OTP`, `BOOKING_CONFIRMED`, `TOKEN_CALLED`, `BOOKING_CANCELLED`, `WAITLIST_OFFER`) on synthetic/staff test handsets.
- [ ] WhatsApp Business Cloud API template delivery verified end-to-end (if enabled) with **all-or-nothing** config validation (`WHATSAPP_*`).
- [ ] Crash-recovery & reconciliation tested: `PENDING` → `ACCEPTED` → `DELIVERED` / `FAILED`, retry backoff, and `DEAD_LETTER` exhaustion via `NotificationDelivery` outbox.
- [ ] Inbound opt-out (`STOP` / carrier suppression) verified updating `NotificationConsent` (`optedIn=false`).
- [ ] External scheduler verified calling `GET/POST /api/cron/waitlist-expire` every 1–5 min with `Authorization: Bearer <CRON_SECRET>`, plus alerting verified on HTTP `207` (partial) and `503` (total failure).
- [ ] Password-reset email provider (`RESEND_API_KEY` + `PASSWORD_RESET_FROM_EMAIL` + India/DPA check) verified live on staging with `ALLOW_DEMO_PASSWORD_RESET` unset/`false` (zero token leakage; Track 3.6 `after()` async dispatch).

## 3. Outstanding Risks

- **No buyer Principal Entity / Meta Business Account:** Cannot register TRAI-DLT templates or verify carrier DLRs under ₹0 free tier.
- **External provider outage/retry behavior:** Unverified against real Indian telecom gateways, throttling, and webhook signing.
- **Password-reset email vendor residency (cross-ref Gate 5):** Confirm DPA/region for Resend (or swap for buyer-approved Indian SMTP/SES `ap-south-1` adapter before real staff onboarding).

## 4. Redacted Evidence Log (Populate Only After Live Staging Tests)

| Check | Date (IST) | Provider / Carrier | Vault Ref / SHA-256 | Reviewer | Result |
|---|---|---|---|---|---|
| `OTP` DLT DLR | _Pending_ | _Pending_ | _Pending_ | _Pending_ | `PENDING` |
| `BOOKING_CONFIRMED` DLR | _Pending_ | _Pending_ | _Pending_ | _Pending_ | `PENDING` |
| `WAITLIST_OFFER` DLR / WA | _Pending_ | _Pending_ | _Pending_ | _Pending_ | `PENDING` |
| Opt-out → `NotificationConsent` | _Pending_ | _Pending_ | _Pending_ | _Pending_ | `PENDING` |
| `/api/cron/waitlist-expire` `200/207/503` alert | _Pending_ | _Pending_ | _Pending_ | _Pending_ | `PENDING` |
| Password-reset email delivery (`RESEND_EMAIL`) | _Pending_ | _Pending_ | _Pending_ | _Pending_ | `PENDING` |
