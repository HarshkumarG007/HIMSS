# KNOWN LIMITATIONS (UNREVIEWED DRAFT)

> **Status:** `UNREVIEWED DRAFT` · Last reviewed: `2026-12-26` · Authoritative snapshot: `main` @ **`f8a38c1`** (`v0.8.1-owner-cli-and-approval-ui`) · Canonical UI: `/known-limitations` · Registry: `REALITY FIRST v1.0.11`

| ID | Severity | Title | Status |
|---|---|---|---|
| `LIM-01` | CRITICAL | Clinical hazards `CH-01`–`CH-17` (+ proposed `CH-18`–`CH-22` for eMAR) unvalidated by practicing clinicians (see [CLINICAL_WORKFLOW_COVERAGE_MATRIX.md](docs/clinical/CLINICAL_WORKFLOW_COVERAGE_MATRIX.md)) | `EXTERNAL_GATE` |
| `LIM-02` | HIGH | No independent signed VAPT / penetration test report | `EXTERNAL_GATE` |
| `LIM-03` | HIGH | Placeholder contact `configure-before-public-launch@example.invalid` | `EXTERNAL_GATE` |
| `LIM-04` | HIGH | CDSCO MDSW (21 Jul 2026) intended-use classification unreviewed (esp. `/ai-studio`, starter DDI, NEWS2-inspired EWS) | `EXTERNAL_GATE` |
| `LIM-05` | HIGH | Free-tier US-region Neon hosting (no India region), snapshot limit, no 180-day WORM/SIEM | `EXTERNAL_GATE` |
| `LIM-06` | MEDIUM | SMS, WhatsApp, email, payments, GSTIN, PM-JAY, and ABDM remain stubbed/fail-closed (`DEMO_NOOP`) | `MITIGATED_DEMO_ONLY` |
| `LIM-07` | MEDIUM | Telemedicine launches external HTTPS links only (no hosted TURN/SFU video, RMP verification, or continuous RPM) | `OPEN` |
| `LIM-08` | LOW | Legacy internal repo/package/storage-key identifiers still contain `himss` (`0` visible legacy UI labels remain) | `OPEN` |
| `LIM-09` | MEDIUM | Neon `production` frozen at `16` migrations (`himss2-dev` verified at **`52`** migrations with `hims_platform` `NOBYPASSRLS`, `102` `FORCE RLS` tables, `17/17` feature flags `false`, and backup branch `br-jolly-unit-avc5ugll` preserved) | `MITIGATED_DEMO_ONLY` |
| `LIM-10` | MEDIUM | Unsigned desktop/mobile installers; shell-only offline PWA + scoped ciphertext-only IndexedDB vault (`INTAKE_NOTE`/`VITALS_DRAFT` only — capped exponential backoff & sync health, zero full offline clinical/billing sync) | `OPEN` |

> **Current Governance & Feature Gate Posture:** Migration `#52` (`20270124000000_task002_platform_owner_governance`) is merged (`PR #18` → `5ddbdae`) and applied strictly to isolated `himss2-dev` (`17/17` feature flags `false` — deny-by-default). `GAP-01`–`GAP-08` exist strictly as pure, zero-DB, zero-PHI `PLATFORM_OWNER`-only synthetic pitch sandboxes at `/platform-admin/showcase` (`PR #20` → `7cb6728`). Clinical **Migration `#53+`** (e.g., closed-loop Digital Nursing / eMAR) remains **NOT authorized** until Gate 6 clinician walkthroughs (`CH-01`–`CH-17`), security/VAPT review, and legal assessment complete. See [EMAR_CANDIDATE_SPEC_PRE_M53.md](docs/clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md).

See `src/lib/reality/registry.ts` and `/known-limitations` for full consequences and mitigations.
