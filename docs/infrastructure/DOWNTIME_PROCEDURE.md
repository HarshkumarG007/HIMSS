# OPD Downtime & Paper-Fallback Procedure (`DOWNTIME_PROCEDURE.md`)

**Scope:** Supervised OPD Pilot (HIMSS 2.0 Phase 17)  
**Status:** **`DRAFT — UNVALIDATED (Requires Hospital Administrator & Clinician Drill Sign-Off)`**

> When internet connectivity, Vercel, or Neon PostgreSQL is unavailable for **> 5 minutes** during OPD hours, clinics switch to controlled paper operations immediately so patient care is never blocked by software downtime.

---

## 1. Pre-Positioning (Before Every OPD Shift)
Keep a locked, numbered **"OPD Downtime Binder"** at Reception and each doctor's desk containing:
- Pre-printed **sequential paper OPD registration slips** with offline prefix `OFF-<FACILITY_CODE>-<YYYYMMDD>-001..100` (distinct from online `HIMS-YYYY-NNNNN` UHIDs so reconciliation never collides).
- Blank **OPD vitals & allergy sheets** (explicit units printed: BP `mmHg`, Pulse `bpm`, Temp `°C`, SpO2 `%`, Weight `kg`, **Active Allergies boxed at top**).
- Blank **prescription & consultation carbon-copy pads** with physician signature/date/time blocks.
- Printed **manual receipt book** (sequential numbered receipts for Cash/UPI collected offline; record external UPI UTR references verbatim).
- Emergency contact card: Hospital Admin, IT On-Call, Clinical Lead.

---

## 2. Triggering & Operating in Downtime Mode
1. **Declare Downtime (Admin / Reception Lead):** Verify `/api/health` fails twice consecutively (`> 2 min` apart). Announce *"OPD Downtime Mode"* to all desks and record **Start Timestamp (IST)**.
2. **Patient Identity Check:** Ask every patient for full name, DOB/age, phone, and any prior printed UHID card. Highlight known **drug allergies in red ink** at the top of the consultation sheet.
3. **Clinical Care Continues on Paper:**
   - Capture vitals (with time and unit) and consultation/prescription notes in carbon duplicate (patient receives copy; hospital retains original in Downtime Binder).
   - **No retroactive guessing:** Record exact clock time of every measurement and signature.
4. **Payments During Downtime:** Record mode, amount (`INR`), receipt number, and UPI transaction ID in the manual receipt book.

---

## 3. Recovery & Post-Outage Reconciliation (Mandatory Before Closing Day)
1. **Confirm Service Health:** IT Lead confirms `GET /api/health` returns `200` (`db: "connected"`) stably for **5 minutes**, verifies login succeeds, and announces *"Recovery Mode — Data Entry Open"*.
2. **Reconcile in Strict Order (Single Designated Operator per Facility):**
   1. **Patients:** Search existing UHID before creating new records (avoid duplicates); log `OFF-...` paper reference in registration notes/audit reference. If an accidental duplicate is discovered later, use controlled `mergePatients` (`CH-05`) — never delete.
   2. **Appointments & Vitals:** Enter offline timestamps accurately (preserve original `measuredAt`).
   3. **Consultations & Allergies:** Authoring doctor transcribes/signs their own paper consultations (never delegate signing to Reception) and uploads/attaches cross-reference to paper sheet serial number. Record any active allergies **before** prescriptions.
   4. **Payments:** Reconcile total manual receipt book INR against entered `Payment` ledger rows (`100%` match required, using paper receipt # as `reference` and `Idempotency-Key` to prevent double-posting).
3. **Physical Binder Retention:** Store signed original paper sheets per hospital medical-record retention policy inside locked medical-records archive.
4. **Post-Incident Review:** Record Downtime Start, Recovery Time, Total Patients Affected, Financial Variance (`₹0.00` required), and Corrective Action inside incident log.

---

## 4. Planned Quarterly Drill Checklist
- [ ] Simulate 15-minute unreachable `/api/health` during synthetic OPD session.
- [ ] Register 3 synthetic patients using `OFF-` paper slips, document allergies + consultation + payment.
- [ ] Restore service, reconcile 100% of records, confirm `npm run verify:invariants` passes (`0` discrepancy).
- [ ] Record drill timing & clinician feedback here (target RTO: `<= 60 min`, financial variance: `₹0.00`).
