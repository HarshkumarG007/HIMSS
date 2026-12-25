# Batch E3 Release-Gate Evidence Index (`docs/operations/evidence/`)

> **Mandatory Hygiene Rule:** **NEVER** commit real patient PHI, database URLs/passwords, API keys, private signing keys, raw unredacted phone numbers, or session tokens into this directory. Store sensitive PDFs/screenshots in your approved access-controlled vault/DMS and place only **redacted summaries, SHA-256 checksums, ticket references, and non-sensitive attestations** here.
>
> **Cost Policy (`2026-12-23`):** Strict **₹0 free-tier-only** until a real hospital signs/purchases a deployment. Paid controls (`VAPT`, `DLT/SMS`, `India PG18 host`, `WORM/SIEM`, `Vercel Pro`, `clinician workshops`) are scoped ready to execute at sale. Overall production verdict stays **`FAIL` (HARD RELEASE HOLD)**.

Track status in [SIX_GATE_RELEASE_TRACKER.md](SIX_GATE_RELEASE_TRACKER.md) *(Draft PR `#4` @ `98ec0f0`, CI `3/3` green; `himss2-dev` upgraded `27→32` + Preview `dpl_BhUBkPnqGJkSuNpi8W3pMQwShC8H` bypass-free + Gate 6 synthetic fixtures provisioned; `production` remains at `16`)* and [BATCH_E3_RELEASE_RECOVERY_PLAN.md](../BATCH_E3_RELEASE_RECOVERY_PLAN.md).

## Subdirectories & Artifacts

| Folder | Gate / Phase | Current Artifact(s) | Status |
|---|---|---|---|
| `00-containment/` | Phase A (Containment & Secret Hygiene) | `github-vercel-readonly-audit.md`, `a03-vercel-decoupling.md`, `github-protection-hardening.md`, `preview-db-isolation.md`, `secret-rotation-checklist.md` | **`PASS`** *(incl. `MFA_HMAC_KEY`/`MFA_ENCRYPTION_KEY`, `himss2-dev` `27→32`, `14/14 PASS`, bypass removed + `dpl_BhUBkPnqGJkSuNpi8W3pMQwShC8H`, `2026-12-24 IST`)* |
| `01-vapt/` | Gate 1 (External VAPT) | `vapt-scope-sheet.md` *(₹0 vendor-ready scope synced to `98ec0f0`: `83` route files, `110` handlers, `26` pages, `41` RLS tables, `32` migrations, MFA/reset delta)* | **`READY TO QUOTE` / `PENDING`** *(paid vendor test pending hospital sale)* |
| `02-messaging/` | Gate 2 (TRAI-DLT / WhatsApp / Email / Cron) | [02-messaging/README.md](02-messaging/README.md) + templates in `05-residency-dpdp/dlt-whatsapp-dpdp-templates.md` *(₹0 drafts; `E-H10` fixed in PR `#4`)* | **`DRAFT READY` / `PENDING`** *(live DLT/WA/email pending buyer entity)* |
| `03-dr-pitr/` | Gate 3 (`32`-Mig DR / PITR & Snapshot) | `dr-drill-report.md` *(Option A PITR `16→27` `PASS`: RTO `~17.3s` ready / `4m 00.2s` verified, RPO `0s` vs `04:56:06Z`)* | **`PARTIAL` / `PENDING`** *(snapshot-based restore `UNVALIDATED` — Free tier `1/1` cap `HTTP 422`; must re-drill `16→32`; reviewer `_Pending_`)* |
| `04-neon-siem/` | Gate 4 (Neon `E-M18` & SIEM) | `gate4-baseline-audit.md` *(live `free_v3` `HTTP 422` protected-branch + zero-India-region proof)*, `deployment-blueprint-and-cost-matrix.md` *(₹0 buyer blueprint)* | **`BLUEPRINT READY` / `PENDING`** *(paid infra pending hospital sale)* |
| `05-residency-dpdp/` | Gate 5 (India / DPDP) | `dlt-whatsapp-dpdp-templates.md` *(₹0 subprocessor matrix, Privacy Notice outline, 6h CERT-In skeleton — Counsel review required)* | **`DRAFT READY` / `PENDING`** *(non-Neon India PG18 + legal sign-off pending sale)* |
| `06-clinical/` | Gate 6 (`CH-01`–`CH-07` + `CH-08`–`CH-17`) | `clinician-walkthrough-kit.md` (`CH-01`–`CH-07`, non-`.demo` `@walkthrough.himss.invalid` fixtures) + [`full-prototype-review-packet-ch08-17.md`](06-clinical/full-prototype-review-packet-ch08-17.md) (`CH-08`–`CH-17`, Slices 11–17 & `REALITY FIRST v1.0.8` printable review packet) | **`READY FOR WALKTHROUGH` / `UNVALIDATED` (`17/17`)** *(awaiting practicing clinicians & counsel)* |

## Per-Artifact Required Metadata

Every submitted final evidence item must state:
1. **Gate / Requirement ID** (e.g., `Gate 3 / DR-27-mig`)
2. **Named Owner** (who produced it)
3. **Completion Date (IST)**
4. **Objective Evidence Reference** (file path or vault URL + SHA-256)
5. **Independent Reviewer** (must differ from software author for Gates 1 & 6)
6. **Explicit Verdict:** `PASS` or `FAIL`
7. **Outstanding Remediation / Residual Risk Items**
