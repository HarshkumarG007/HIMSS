# KNOWN LIMITATIONS (UNREVIEWED DRAFT)

> **Status:** `UNREVIEWED DRAFT` · Last reviewed: `2026-12-24` · Canonical UI: `/known-limitations`

| ID | Severity | Title | Status |
|---|---|---|---|
| `LIM-01` | CRITICAL | Clinical hazards CH-01–CH-17 unvalidated by practicing clinicians | `EXTERNAL_GATE` |
| `LIM-02` | HIGH | No independent signed VAPT / penetration test report | `EXTERNAL_GATE` |
| `LIM-03` | HIGH | Placeholder contact `configure-before-public-launch@example.invalid` | `EXTERNAL_GATE` |
| `LIM-04` | HIGH | CDSCO MDSW (21 Jul 2026) intended-use classification unreviewed | `EXTERNAL_GATE` |
| `LIM-05` | HIGH | Free-tier US-region hosting, snapshot limit, no 180-day SIEM | `EXTERNAL_GATE` |
| `LIM-06` | MEDIUM | SMS, WhatsApp, email, payments, PM-JAY, ABDM stubbed/inactive | `MITIGATED_DEMO_ONLY` |
| `LIM-07` | MEDIUM | Telemedicine external HTTPS link launcher only (no hosted TURN/video/RMP verify) | `OPEN` |
| `LIM-08` | LOW | Legacy internal repo/package identifiers still contain `himss` | `OPEN` |
| `LIM-09` | MEDIUM | Neon `production` frozen at 16 migrations (`himss2-dev` verified at 43 with backup branch) | `MITIGATED_DEMO_ONLY` |
| `LIM-10` | MEDIUM | Unsigned desktop/mobile installers; shell-only offline PWA (zero offline PHI sync) | `OPEN` |

See `src/lib/reality/registry.ts` and `/known-limitations` for full consequences and mitigations.
