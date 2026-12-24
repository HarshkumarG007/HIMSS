# Gate 2 & 5 — TRAI-DLT, WhatsApp & DPDP Act 2023 Template Pack

> **Cost to Prepare:** **₹0** — **DRAFT TEMPLATES ONLY — Legal/Counsel, DPO & Telecom/DLT Operator Review Required before live submission or patient use.** Zero carrier registrations purchased, zero real phones/PHI used.

---

## 1. Gate 2 — TRAI-DLT SMS Integration & Template Pack (`src/lib/verification-provider.ts`, `src/lib/notification-provider.ts`)

### 1.1 Environment Variables Required (When Buyer Activates Live SMS)
- `OTP_PROVIDER="TRAI_DLT"`
- `SMS_DLT_API_URL` (`https://` only — embedded credentials rejected by `assertSafeGatewayUrl`)
- `SMS_DLT_STATUS_URL` (`https://` GET `?messageId=<extId>` returning `{ status: "DELIVERED"|"SENT"|"FAILED", error? }`)
- `SMS_DLT_API_KEY` (`Authorization: Bearer <key>`)
- `SMS_DLT_ENTITY_ID` (buyer hospital's Principal Entity ID from Airtel/Jio/Vi/BSNL DLT portal)
- `SMS_DLT_SENDER_ID` (6-char approved header, e.g. `HIMSSP` — buyer-registered)
- `SMS_DLT_OTP_TEMPLATE_ID` (DLT template ID for OTP)
- `SMS_DLT_TEMPLATE_MAP_JSON` (JSON mapping `BOOKING_CONFIRMED`, `TOKEN_CALLED`, `BOOKING_CANCELLED`, `WAITLIST_OFFER` → DLT template IDs)

*Note on `E-H10` (reconciled @ `e8c8b37`):* `getNotificationProvider()` now **fails closed in production** (fixed in Track 3 / PR `#4`, merged in `e8c8b37`) instead of falling back to `DemoNoOpNotificationProvider`. Gate 2 verification must confirm live `SMS_DLT_*` vars are present and non-stub responses return `ACCEPTED` → `DELIVERED`.

### 1.2 Draft DLT SMS Templates *(Submit Under Buyer's Principal Entity — Adjust `{#var#}` to Portal Rules)*

| Code Key | Category | Exact Adapter Payload Fields | Suggested DLT Body Text *(Zero Diagnosis / Zero PHI!)* |
|---|---|---|---|
| **OTP (`TraiDltOtpVerificationProvider`)** | Service Implicit / Transactional | `variables: { code, expiresAt }` + `Idempotency-Key` | `Your {#var#} verification OTP is {#var#}. Valid until {#var#}. Do not share this code with anyone. - {#var#}` |
| **`BOOKING_CONFIRMED`** | Service Implicit | `tokenDisplay`, `facilityCode`, `params` | `Your OPD token {#var#} at {#var#} is confirmed. Show this token at reception/kiosk. - {#var#}` |
| **`TOKEN_CALLED`** | Service Implicit | `tokenDisplay`, `facilityCode`, `params` | `Token {#var#} at {#var#} is now called. Please proceed to your assigned consultation room. - {#var#}` |
| **`BOOKING_CANCELLED`** | Service Implicit | `tokenDisplay`, `facilityCode`, `params` | `Your OPD appointment token {#var#} at {#var#} has been cancelled. Contact reception for help. - {#var#}` |
| **`WAITLIST_OFFER`** | Service Implicit | `tokenDisplay`, `facilityCode`, `params` | `An OPD slot offer ({#var#}) is available at {#var#}. Please accept before expiry or ignore to decline. - {#var#}` |

*(Safety rule: Never place diagnosis, specialty sensitivity like psychiatry/HIV/oncology, or full patient name inside SMS/WhatsApp payloads — token code & facility code only!)*

---

## 2. Gate 2 — Meta WhatsApp Business Cloud API Template Pack (`WhatsAppBusinessAdapter`)

- **Required Env Vars:** `WHATSAPP_API_URL` (`https://graph.facebook.com/v21.0`), `WHATSAPP_PHONE_NUMBER_ID` (`5–30` digits), `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_TEMPLATE_LANG` (e.g., `en` / `hi`), `WHATSAPP_TEMPLATE_MAP_JSON`, optional `WHATSAPP_STATUS_URL`.
- **Exact Adapter Payload Catch (`src/lib/notification-provider.ts:341-346`):** `WhatsAppBusinessAdapter` sends **exact `2` positional body parameters**:
  - `{{1}}` = **`msg.tokenDisplay`** (e.g., `OPD-104` or `OFFER`)
  - `{{2}}` = **`msg.facilityCode`** (e.g., `MAIN`)
  - *Headers:* Meta Cloud API does **not** accept custom `Idempotency-Key` headers (omitted cleanly by adapter).
  - *Recipient format:* `91<10-digit>` (no leading `+`).

| Code Key | Meta Category | Exact Template Body (`{{1}}`, `{{2}}`) |
|---|---|---|
| `BOOKING_CONFIRMED` | `UTILITY` | `Your OPD appointment token *{{1}}* at facility *{{2}}* is confirmed. Please check in on arrival.` |
| `TOKEN_CALLED` | `UTILITY` | `Token *{{1}}* at facility *{{2}}* has been called. Please proceed to the consultation room.` |
| `BOOKING_CANCELLED` | `UTILITY` | `Your OPD token *{{1}}* at facility *{{2}}* has been cancelled. Contact reception if you need a new slot.` |
| `WAITLIST_OFFER` | `UTILITY` | `A waitlist slot offer (*{{1}}*) is open at facility *{{2}}*. Accept promptly before the offer expires.` |

### 2.1 Gate 2 Live Test Checklist (Execute on Staff Handsets Only — Zero PHI)
- [ ] >=1 real carrier **DLR (`DELIVERED`)** per SMS template & >=1 **Meta WhatsApp receipt** recorded in `NotificationDelivery` (phones masked `***1234` in evidence).
- [ ] Duplicate/retry idempotency verified (`Idempotency-Key` on SMS).
- [ ] `STOP` opt-out flow updates `NotificationConsent` (`optedIn=false`, `optedOutAt` set) and blocks subsequent sends (`CONSENT_REQUIRED`).
- [ ] Crash/stuck-worker recovery & `DEAD_LETTER` transition verified.
- [ ] External scheduler hits `GET`/`POST /api/cron/waitlist-expire` with `Authorization: Bearer <CRON_SECRET>` every `1–5` min and fires ops alert on non-`200` (`207`/`503`).
- [ ] Confirm `DevOnlyStubVerificationProvider` returns `503` in `NODE_ENV=production` when SMS vars are unset.

---

## 3. Gate 5 — DPDP Act 2023 Compliance & Subprocessor Template Pack *(DRAFT — Counsel Review Required)*

### 3.1 Subprocessor & Data Processing Agreement (DPA) Matrix (Complete Per Buyer Stack)

| Vendor / Category | Role | Data Processed | Region | DPA Status | Notes |
|---|---|---|---|---|---|
| **PostgreSQL Host** (e.g., AWS RDS `ap-south-1` / On-Prem) | Data Processor | Full clinical/billing/audit DB | **India (`ap-south-1`)** | `_Pending_` | Neon currently has **no India region** — replace before real PHI |
| **App Hosting / CDN / WAF** (e.g., Vercel Pro `bom1` / AWS / On-Prem) | Data Processor | Transit HTTP + logs | **India (`bom1`/`ap-south-1`)** | `_Pending_` | Hobby tier is non-commercial |
| **WORM Backup / SIEM** (e.g., AWS S3 Object-Lock `ap-south-1`) | Data Processor | `AuditLog` exports (`180d+`) | **India (`ap-south-1`)** | `_Pending_` | Compliance mode lock |
| **SMS Gateway (TRAI-DLT)** | Data Processor | Phone + token/facility code | **India** | `_Pending_` | Zero diagnosis in payload |
| **Meta WhatsApp Business API** | Data Processor | Phone + token/facility code | Confirm region / SCCs | `_Pending_` | Obtain counsel sign-off on cross-border Meta terms |
| **Error Monitoring / Alerting** (e.g., Sentry / CloudWatch) | Data Processor | Masked telemetry / error codes | **India** preferred | `_Pending_` | Scrub PHI/cookies from traces |

### 3.2 Draft Privacy Notice Outline (Hospital = Data Fiduciary)
1. **Identity & Contact:** Hospital legal name, address, appointed **Data Protection Officer (DPO) / Grievance Officer** email & phone, SLA.
2. **Categories & Purposes:** Demographics/UHID, contact (keyed HMAC for OTP/cap), appointments/tokens, vitals, allergies, consultations/amendments, billing/payments, audit logs — strictly for care delivery, queue notifications, billing, and statutory safety/audit obligations.
3. **Consent & Withdrawal:** Separate opt-in for SMS/WhatsApp notifications (`NotificationConsent`), withdrawable anytime (`STOP` or reception desk); treatment/emergency care **never** conditional on marketing.
4. **Data-Principal Rights vs Statutory Retention:** Right to access/summary, correction, grievance redressal, nomination, and erasure — **explicitly reconciled with Indian statutory medical-record retention laws** (clinical & tax/payment records retained append-only per law; marketing/notification consent erased on withdrawal).
5. **Cross-Border Disclosures:** State clearly if any subprocessor (e.g., WhatsApp) processes metadata outside India.
6. **Languages:** Publish in **English, Hindi**, and buyer's state language(s) (DPDP Eighth Schedule alignment).

### 3.3 CERT-In 6-Hour Cyber Incident & DPDP Breach Runbook Skeleton
| Window | Action | Owner |
|---|---|---|
| **T + 0 min** | Detect & preserve logs (`AuditLog` export, DB logs, WAF/edge logs, server clock offset vs NTP). **Do NOT alter/wipe evidence.** | On-Call SRE |
| **T + 30 min** | Contain (revoke compromised `sessionVersion` / API keys / Kiosk tokens / DB roles; isolate affected facility/account; preserve snapshot). | Incident Commander |
| **T + 2 hrs** | Scope affected data categories, tenant(s), count of data principals, and root cause (using offline verified audit exports). | Security + DBA |
| **T + 6 hrs** | **Statutory CERT-In report** (applicable reportable cyber incidents per 2022 Directions — verify applicability with counsel!). | Legal / DPO |
| **T + DPDP window** | Notify **Data Protection Board of India** & affected data principals per notified DPDP Rules (confirm exact format/SLA with counsel). | Hospital DPO + Leadership |
| **T + 7 days** | Written post-incident RCA, fix PR, regression test, and VAPT re-check if auth/data boundary impacted. | Engineering Lead |
