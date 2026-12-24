# Track 1 RFC — Offline LAN-First & Multi-Platform Deployment (`Windows`, `macOS`, `iPadOS`, `Android`)

**Status:** **`SCAFFOLDED — NOT PRODUCTION-VERIFIED`** *(Initial Option A LAN-first scaffold landed in `e8c8b37` / `v0.3.0-engineering-baseline`: `deploy/onprem/`, zero-PHI `public/sw.js` + `ServiceWorkerRegistrar`, and compiling `src-tauri/` thin client. Not code-signed, not notarized, not field-tested on hospital LAN hardware.)*  
**Date:** `2026-12-24 (IST)`  
**Companion ADR:** [ADR-033](../decisions.md)  
**Cross-References:** [INDIA_REGULATORY_MATRIX.md](../compliance/INDIA_REGULATORY_MATRIX.md) · [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) *(paper downtime SOP maintained operationally alongside this RFC)*

> **Non-Negotiable Preconditions & Legal Notice:**
> 1. Implementation does **not** begin until Batch E3 external gates and practicing-clinician sign-off on `CH-01`–`CH-07` pass.
> 2. This document is **engineering architecture guidance, not legal advice**. Hospital legal counsel, a DPO, and regulatory advisors must validate every statutory obligation below prior to any real-patient deployment.
> 3. **Cost policy:** Zero paid tooling/certificates/hardware required until a hospital customer purchases an on-premise deployment.

---

## 1. Core Architectural Principle: LAN-First Authoritative Core (Not Split-Brain Client Sync)

**Decision:** Deploy **one authoritative On-Premise Core Server per hospital facility** on the hospital's local area network (LAN), running **PostgreSQL 18 + Next.js standalone Node.js + local TLS/mTLS reverse proxy**, with **Windows/macOS desktop shells and iPadOS/Android tablet clients operating as thin, zero-PHI-at-rest clients** over encrypted LAN.

### Why Offline Client-Side Sync (`IndexedDB` / `SQLite` / CRDT) Is Explicitly Rejected

| Clinical / Security Guarantee | Client-Side Offline Replica | LAN-First Authoritative PostgreSQL 18 Core |
| :--- | :--- | :--- |
| **Token & Slot Oversell Prevention** | Breaks under partition (double-issued queue tokens / oversold slots) | **Preserved** (`SlotInstance FOR UPDATE`, atomic sequence allocation) |
| **Allergy Conflict Screening (`CH-02`)** | Dangerous stale-cache misses (newly recorded `Penicillin` allergy on Tablet A invisible to Tablet B) | **Preserved** (live `PatientAllergy` + merged-source lookup in save tx) |
| **Tamper-Evident Audit Chain (`AuditLog` v2)** | Cannot maintain single linear SHA-256 chain offline across devices | **Preserved** (`AuditChainState` serialization + `prevent_append_only_mutation()`) |
| **Instant Revocation (`sessionVersion`, MFA, Membership)** | Deactivated staff devices retain local PHI & write capability until sync | **Preserved** (live `load_session_user_context` on every request) |
| **Lost / Stolen Tablet PHI Exposure** | High breach impact (local decrypted/cached patient records) | **Minimized** (`Cache-Control: no-store`, volatile memory only, MDM remote wipe) |
| **SQL `FORCE RLS` & `SECURITY DEFINER` RPCs** | Cannot run PostgreSQL RLS inside a browser or SQLite | **Preserved identically** (zero forked auth/RBAC/audit logic) |

---

## 2. Reference Network & Deployment Topology

```mermaid
flowchart TB
    subgraph LAN["Hospital Isolated Clinical VLAN (WPA3-Enterprise / Wired, Zero Public Exposure)"]
        CORE["On-Prem Core Server (Linux / Windows Server / macOS Host)<br/>PostgreSQL 18 (hims_app NOBYPASSRLS) + Next.js Standalone<br/>Local Caddy/nginx TLS 1.3 + Optional mTLS<br/>UPS + Full-Disk Encryption + RAID-1 NVMe"]
        WIN["Windows 11 Desktops<br/>(Tauri 2 Thin Shell, EV-Signed)"]
        MAC["macOS Workstations<br/>(Tauri 2 Thin Shell, Notarized)"]
        IPAD["iPadOS / Android Tablets<br/>(Supervised MDM PWA / Capacitor)<br/>Volatile Session Only"]
        KIOSK["Reception Kiosk & TV Display<br/>(/kiosk Token Auth, /display Zero-PHI)"]
        NAS["Local Encrypted Backup NAS<br/>(3-2-1 + WORM AuditExport Bundles)"]
    end

    WIN -->|"HTTPS / TLS 1.3 (LAN)"| CORE
    MAC -->|"HTTPS / TLS 1.3 (LAN)"| CORE
    IPAD -->|"HTTPS / TLS 1.3 (LAN)"| CORE
    KIOSK -->|"HTTPS / TLS 1.3 (LAN)"| CORE
    CORE -->|"Encrypted pg_basebackup + WAL + Ed25519 AuditExport"| NAS
    CORE -.->|"Optional Egress Only (ISP Up):<br/>DLT SMS / WA / Resend / India Cloud Backup"| EXT["Approved India-Region External Services"]
```

---

## 3. Multi-Platform Client Strategy

| Platform | Recommended Packaging | Offline / Resilience Model | Security & Distribution Controls |
| :--- | :--- | :--- | :--- |
| **Core Server (On-Prem)** | Hardened **Linux (Debian/Ubuntu LTS) + Docker Compose / systemd** *(preferred)*; optional **Windows Service (WSL2 or native PG18 + Node LTS)** or **macOS `launchd`** for small clinics | Survives **100% ISP outages** with zero feature degradation for LAN users; UPS graceful shutdown on power loss | Full-disk encryption (LUKS / BitLocker / FileVault), dedicated non-admin `hims_app` role, firewall allowing **only** clinical VLAN `443`, `5432` bound strictly to `127.0.0.1` / private bridge |
| **Windows Desktop (`10/11`)** | **Tauri 2** *(preferred: WebView2, ~10 MB installer, Rust host, minimal attack surface)* or hardened **Electron** (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`) | Connects to LAN Core Server; prints receipts/tokens via OS spooler even during ISP outage | EV Code Signing (SmartScreen), pinned internal CA root certificate, `disable-devtools` in release, Ed25519-signed offline `.msi`/`.exe` update packages, zero local patient DB |
| **macOS Desktop (`macOS 13+`)** | **Tauri 2** Universal Binary (`arm64` + `x86_64`) | Same LAN-first thin client; AirPrint / CUPS local printing | Apple Developer ID signing + Notarization (Gatekeeper), Hardened Runtime, pinned LAN CA, signed offline `.dmg` updates |
| **iPadOS & Android Tablets** | **Hardened PWA** *(Phase T1.2)* or **Capacitor** thin wrapper *(Phase T1.3 if native USB/BT thermal printing or hardware barcode scanning is required)* | Full LAN continuity; volatile RAM only; zero IndexedDB PHI persistence; instant re-auth after idle screen lock | **MDM Supervised Mode** (Apple Business Manager / Android Enterprise), certificate-based Wi-Fi (`WPA3-Enterprise` / `802.1X`), Guided Access / Lock Task for kiosks, automatic screen timeout (`<= 2 min` bedside) |
| **Kiosk & Queue Display** | Existing `/kiosk` (`KioskDevice` hashed device token) + `/display/[facilityCode]` (zero-PHI TV view) | Continues issuing tokens & calling queues locally during ISP outage | Dedicated read-only/device-scoped token, revocable from `/scheduling`, zero patient PII on display screens |

---

## 4. Failure-Mode & Offline Survivability Matrix

| Failure Scenario | Expected Behavior | Operator Action |
| :--- | :--- | :--- |
| **Internet (ISP) Outage** | **Full clinical/OPD/IPD/billing operation continues on LAN.** External SMS/WhatsApp/email stay queued (`PENDING` / `RETRYING`) in `NotificationDelivery` outbox and drain automatically after reconnect. *(Note: password-reset email requires ISP; hospital `ADMIN` fallback SOP handles locked staff locally.)* | Monitor outbox backlog banner; verify `CRON_SECRET` local timer runs `waitlist-expire` locally. |
| **Single Workstation / Tablet Crash** | Zero committed data lost (all state resides in PostgreSQL 18). Unsaved draft notes remain transient (avoiding PHI persistence on shared hardware). | Re-open app on replacement device; re-authenticate. |
| **Power Cut** | UPS bridges generator cutover (`>= 15–30 min`); automated graceful shutdown if battery hits threshold (`fsync=on`, `synchronous_commit=on`). | Confirm UPS battery alarms & generator monthly tests. |
| **Core Server Hardware Failure** | Trigger the facility's written paper downtime procedure (`DOWNTIME_PROCEDURE` SOP): switch to pre-numbered paper token/prescription/billing pads (explicit **no ad-hoc shadow spreadsheets** rule). | Restore latest encrypted `pg_basebackup` + WAL onto cold standby host, verify `verify:invariants` + `audit:verify`, then enter downtime sheets with timestamps & `[DOWNTIME-RECON]` tags. |
| **NTP / Internet Time Loss** | Local hardware RTC + **local Stratum-1/GPS or LAN NTP server** keeps clock monotonic so TOTP `±1` step (`30s`), cookie `exp`, and `AuditLog` timestamps stay aligned. | Alert if host clock skew exceeds **`±15s`**. |
| **Multi-Branch Clinic Sync** | **Deferred:** Active-active multi-site writes are **out of scope**. Choose either (a) one authoritative Core Server per facility, or (b) WireGuard VPN site-to-site linking satellite desks to one India-region PostgreSQL 18 primary. | Revisit only with explicit conflict/clinical-safety ADR. |

---

## 5. On-Premise Security, Key Custody & Backup Architecture

1. **Network Segmentation:** Place hospital clinical workstations, tablets, kiosks, and Core Server on a dedicated clinical VLAN — isolated from guest Wi-Fi, CCTV, and IoT printers. Disable inbound WAN port-forwarding completely.
2. **TLS & Optional mTLS:** Run an internal Certificate Authority (e.g., `step-ca` / AD CS) issuing short-lived TLS 1.3 certs for `hims.lan` (and optional client mTLS certs pushed via MDM to authorized tablets/desktops). Pin the internal CA inside Tauri/MDM profiles; never ignore cert errors.
3. **Host Secrets & Rotation:** Store `AUTH_SECRET`, `MFA_ENCRYPTION_KEY`, `MFA_HMAC_KEY`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, `PASSWORD_RESET_HMAC_SECRET`, `CRON_SECRET`, and the **`Ed25519` audit-export private signing key** in OS-protected storage (Linux root-only `0600` systemd credentials / TPM 2.0, Windows DPAPI, macOS Keychain — **never** inside app bundles, client builds, or USB backups in plaintext).
4. **3-2-1 Encrypted Backup & WORM Audit Retention:**
   - **Daily** encrypted `pg_dump` / `pg_basebackup` + continuous WAL shipping to a local encrypted NAS (separate physical enclosure, immutable snapshot / append-only SMB/S3 lock).
   - **Daily/Weekly** `hims_audit_reader` streaming **`Ed25519`-signed `AuditExport`** bundles archived for **`>= 180` days** (CERT-In baseline; longer per medical-record retention law).
   - **Off-site copy:** encrypted (`age` / KMS) archive rotated onto air-gapped USB in a locked safe **or** India-region (`ap-south-1` / `asia-south1`) object storage.
   - **Quarterly restore drill:** automated restore to isolated test host + `verify:pg-objects`, `verify:privileges`, `verify:invariants`, and offline `audit:verify --require-signature`.
5. **Signed Offline Updates & Supply Chain:** Air-gapped hospitals update via Ed25519-signed bundles verified before install, accompanied by **SBOM (`CycloneDX`/`SPDX`)**, SHA-256 checksums, and database backup snapshot prior to running `prisma migrate deploy` + `apply-privilege-separation.ts` + post-migrate verify scripts.

---

## 6. Legal & Regulatory Compliance Matrix (India — Legal Counsel Sign-Off Required)

*Cross-reference full baseline table in [INDIA_REGULATORY_MATRIX.md](../compliance/INDIA_REGULATORY_MATRIX.md). **Not legal advice.***

| Statute / Framework | On-Prem / Offline Design Alignment | Remaining Non-Code Obligation (Buyer + Counsel) |
| :--- | :--- | :--- |
| **DPDP Act 2023 & DPDP Rules 2025 (`G.S.R. 846(E)`)** | **100% India / on-premise PHI residency by default** (zero unintended US/foreign telemetry or replicas). Role-based access, `FORCE RLS`, encryption, audit chain, and consent logs (`NotificationConsent`). | Written **Data Fiduciary (Hospital) ↔ Data Processor (Vendor)** DPA; published multilingual Privacy Notice; named DPO / Grievance Officer; core DPDP Rules compliance window (`May 13, 2027`); Data Principal erasure requests reconciled with statutory medical-record retention laws. |
| **IT Act 2000 / SPDI Rules & CERT-In Directions (2022)** | NTP clock sync (`<= ±15s`), **`180`-day** tamper-evident signed `AuditExport` retention, mandatory `ADMIN` MFA (`Track 3.6`), strict CSP/CSRF/auth hardening. | **6-hour CERT-In cyber-incident reporting SOP** with named incident commander & offline contact tree; annual third-party security audit / VAPT. |
| **Clinical Establishments Act & NMC Record Retention** | Immutable signed consultations + append-only `ConsultationAmendment` (`CH-03`), non-destructive patient merge (`CH-05`), printable patient summaries. | Confirm state-specific OPD/IPD/medico-legal retention durations (commonly 3–5+ yrs IPD; longer for pediatric/MLC records) & patient-access request SOP. |
| **ABDM / FHIR Interoperability (Phase 23)** | Strictly deferred — current Tenth-unit integer storage (`0.1 Cel`, `0.1 cm`) planned to map cleanly to space-free UCUM codes (`10*-1.Cel`, `0.1.cm`) in Phase 23. | Sandbox certification, ABHA consent-artefact flows, HIP/HIU onboarding before advertising ABDM compliance. |
| **CDSCO Medical Device / SaMD Boundary (`CH-07`)** | **Zero AI diagnosis, automated triage, or automated dosing calculators** (`ADR-029` / `ADR-031`). | Mandatory regulatory re-assessment before introducing any Clinical Decision Support (CDS) algorithm. |
| **Telemedicine / Messaging (`TRAI-DLT` / NMC)** | Outbox gracefully pauses external sends when ISP is down; fails closed when live credentials are absent (`E-H10`). | Hospital's own Principal Entity ID, approved DLT templates, WhatsApp opt-in governance. |
| **Software Licensing & OS Trust** | Open/audited dependency allowlist (`audit:deps`), zero unverified runtime CDN dependencies on LAN pages (self-hosted fonts/assets). | Third-party license review before distributing binaries; EV Code Signing (Windows) & Apple Notarization (macOS) before hospital rollout. |

---

## 7. Phased Implementation Roadmap (Starts Only After Batch E3 Gates Close)

| Phase | Deliverable | Exit Gate |
| :--- | :--- | :--- |
| **`T1.0` — Design Sign-Off** | Approve this RFC + legal review + hardware spec sheet (`CPU/RAM/NVMe/UPS/NAS`). | Written approval from Architect, Security, Legal/DPO, and Pilot Hospital IT. |
| **`T1.1` — Hardened On-Prem Core Bundle** | Reproducible Docker/systemd installer (`PG 18` + `Next.js standalone` + `Caddy` internal CA + local cron + `pg_basebackup`/WORM scripts + offline `audit:verify`). | Fresh-machine install, ISP-unplugged 24h soak test, UPS graceful-shutdown test, full restore drill (`RTO`/`RPO` measured). |
| **`T1.2` — Windows & macOS Desktop + Supervised Tablet PWA** | Signed Tauri 2 desktop shells (`.msi`/`.dmg`), MDM profile templates for iPadOS/Android PWA (`zero local PHI`, auto-lock), CUPS/Spooler receipt printing. | Pen-test of desktop shell IPC & cert pinning, lost-device wipe drill, `NVDA`/`VoiceOver`/`TalkBack` AT check. |
| **`T1.3` — Optional Native Tablet Wrapper** *(only if needed)* | Capacitor shell solely if direct Bluetooth/USB thermal printing or camera barcode scanning requires native APIs. | Hardware compatibility matrix verified on pilot hospital devices. |
| **`T1.4` — Pilot Cutover & Hospital Sign-Off** | Parallel shadow run, paper downtime SOP drill, external VAPT on actual LAN topology, practicing-clinician sign-off. | Written Go-Live authorization by Hospital Medical Director + DPO + Security Lead. |

---

## 8. Rejected Alternatives

1. **Browser `IndexedDB` / `PouchDB` / `SQLite` multi-master offline sync** — violates allergy freshness (`CH-02`), slot/token uniqueness, `AuditLog` hash chain continuity, and live session/MFA revocation.
2. **Bundling PostgreSQL inside every staff Windows/macOS laptop** — creates uncontrolled PHI sprawl, backup failures, and split-brain divergence.
3. **Allowing self-signed HTTPS warnings / disabling TLS on LAN** — exposes staff credentials, MFA codes, session cookies, and PHI to LAN ARP/MITM sniffing (and breaks `__Host-` Secure cookies).
4. **Routing hospital-local LAN traffic through US cloud regions** — violates offline survivability and creates avoidable DPDP cross-border transfer risk.
