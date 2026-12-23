# Batch E3 Release-Gate Evidence Index (`docs/operations/evidence/`)

> **Mandatory Hygiene Rule:** **NEVER** commit real patient PHI, database URLs/passwords, API keys, private signing keys, raw unredacted phone numbers, or session tokens into this directory. Store sensitive PDFs/screenshots in your approved access-controlled vault/DMS and place only **redacted summaries, SHA-256 checksums, ticket references, and non-sensitive attestations** here.
>
> **Cost Policy (`2026-12-23`):** Strict **₹0 free-tier-only** until a real hospital signs/purchases a deployment. Paid controls (`VAPT`, `DLT/SMS`, `India PG18 host`, `WORM/SIEM`, `Vercel Pro`, `clinician workshops`) are scoped ready to execute at sale. Overall production verdict stays **`FAIL` (HARD RELEASE HOLD)**.

Track status in [BATCH_E3_RELEASE_RECOVERY_PLAN.md](../BATCH_E3_RELEASE_RECOVERY_PLAN.md).

## Subdirectories & Artifacts

| Folder | Gate / Phase | Current Artifact(s) | Status |
|---|---|---|---|
| `00-containment/` | Phase A (Containment & Secret Hygiene) | `github-vercel-readonly-audit.md`, `a03-vercel-decoupling.md`, `github-protection-hardening.md`, `preview-db-isolation.md`, `secret-rotation-checklist.md` | **`PASS`** *(all containment, secret rotation & owner-confirmed Vercel cleanup complete)* |
| `01-vapt/` | Gate 1 (External VAPT) | `vapt-scope-sheet.md` *(₹0 vendor-ready scope: `76` files / `103` handlers, `23` pages)* | **`READY TO QUOTE` / `BLOCKED`** *(paid vendor test pending hospital sale)* |
| `02-messaging/` | Gate 2 (TRAI-DLT / WhatsApp) | Template pack in `05-residency-dpdp/dlt-whatsapp-dpdp-templates.md` *(₹0 drafts)* | **`DRAFT READY` / `BLOCKED`** *(live DLT/WA pending buyer entity)* |
| `03-dr-pitr/` | Gate 3 (27-Mig DR / PITR) | `dr-drill-report.md` *(PITR `16→27` `PASS`: RTO `~17.3s` ready / `4m 00.2s` verified, RPO `0s` vs `04:56:06Z`)* | **`PARTIAL`** *(snapshot-based restore `UNVALIDATED` — Free tier `1/1` cap `HTTP 422`; reviewer `_Pending_`)* |
| `04-neon-siem/` | Gate 4 (Neon `E-M18` & SIEM) | `gate4-baseline-audit.md` *(live `free_v3` `HTTP 422` protected-branch + zero-India-region proof)*, `deployment-blueprint-and-cost-matrix.md` *(₹0 buyer blueprint)* | **`BLUEPRINT READY` / `BLOCKED`** *(paid infra pending hospital sale)* |
| `05-residency-dpdp/` | Gate 5 (India / DPDP) | `dlt-whatsapp-dpdp-templates.md` *(₹0 subprocessor matrix, Privacy Notice outline, 6h CERT-In skeleton — Counsel review required)* | **`DRAFT READY` / `BLOCKED`** *(non-Neon India PG18 + legal sign-off pending sale)* |
| `06-clinical/` | Gate 6 (`CH-01`–`CH-07`) | `clinician-walkthrough-kit.md` *(₹0 runnable-today Preview script + `E-M14` SOP + EN/HI + manual AT + sign-off sheet)* | **`KIT READY` / `UNVALIDATED`** *(awaiting practicing clinicians)* |

## Per-Artifact Required Metadata

Every submitted final evidence item must state:
1. **Gate / Requirement ID** (e.g., `Gate 3 / DR-27-mig`)
2. **Named Owner** (who produced it)
3. **Completion Date (IST)**
4. **Objective Evidence Reference** (file path or vault URL + SHA-256)
5. **Independent Reviewer** (must differ from software author for Gates 1 & 6)
6. **Explicit Verdict:** `PASS` or `FAIL`
7. **Outstanding Remediation / Residual Risk Items**
