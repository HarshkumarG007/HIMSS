/**
 * Database invariant checker for HIMSS Portal (Phase 17.3-B Strict Suite).
 * Covers financial/bed invariants, versioned v1/v2 AuditLog chain & AuditChainState high-water mark,
 * AuditExport checkpoint reconciliation, Phase 17/17.1/17.2 scheduling/queue/waitlist/merge/tenant
 * consistency, ENABLE+FORCE RLS coverage, and append-only trigger/grant guarantees.
 *
 * Usage: npm run verify:invariants
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import {
  AUDIT_GENESIS_PREV_HASH,
  buildAuditExportBundle,
  verifyDbAuditChain,
  type AuditHashVersion,
} from "../src/lib/audit-export";
import { calculateBillTotals } from "../src/lib/money";

const prisma = createPgPrismaClient(process.env.DATABASE_URL || "");

const REQUIRED_RLS_TABLES = [
  "Organization",
  "Facility",
  "Department",
  "FacilityMembership",
  "User",
  "Doctor",
  "Patient",
  "Appointment",
  "Consultation",
  "PrescriptionItem",
  "Ward",
  "Bed",
  "Admission",
  "Bill",
  "BillItem",
  "Payment",
  "Discharge",
  "AuditLog",
  "AuditExport",
  "Room",
  "Resource",
  "PriorityPolicy",
  "ScheduleTemplate",
  "ScheduleException",
  "SlotInstance",
  "QueueSession",
  "KioskDevice",
  "QueueToken",
  "QueueEvent",
  "PatientAllergy",
  "PatientVital",
  "ConsultationAmendment",
  "PatientMergeLog",
  "WaitlistEntry",
  "NotificationDelivery",
  "OtpChallenge",
  "NotificationConsent",
  "UserMfaFactor",
  "UserMfaRecoveryCode",
  "MfaChallenge",
  "PasswordResetToken",
  "PractitionerCredential",
  "CareService",
  "CareReferral",
  "CareConsent",
  "DietaryAssessment",
  "CarePlan",
  "CarePlanItem",
  "PhysioYogaAssessment",
  "GroupSession",
  "GroupSessionAttendee",
  "MentalHealthAccessGrant",
  "MentalHealthNote",
  "WellnessAssessment",
  "CarePlanReview",
  "PatientCondition",
  "ActiveMedication",
  "PatientDocument",
  "MedicationCatalog",
  "PharmacyBatch",
  "PurchaseOrder",
  "GoodsReceipt",
  "PharmacyDispense",
  "LabTestCatalog",
  "LabOrder",
  "LabResult",
  "TariffItem",
  "InsuranceClaim",
  "CashDrawerShift",
  "TeleconsultSession",
  "OtBooking",
  "BloodUnit",
  "AmbulanceUnit",
  "AmbulanceDispatch",
  "IcuFlowsheetEntry",
  "ImmunizationRecord",
  "NotifiableDiseaseCase",
  "FieldDraftSubmission",
  "DataPrincipalRequest",
  "BreakGlassRequest",
  "IntegrationOutboxEvent",
  "AiDraftReview",
  "FollowUpReminder",
  "AbdmConsentRecord",
  "ClinicalAlert",
  "MedicationReconciliation",
  "PatientReportedOutcome",
  "ClinicalAlertEvent",
  "TreatmentCostEstimate",
  "AssistanceApplication",
  "EmergencyTransfer",
  "RuralClinicReferral",
  "ClinicalIncident",
  "SharedHealthRecordGrant",
  "VoluntaryBloodDonor",
  "OrganReferralLog",
] as const;

const APPEND_ONLY_TRIGGERS = [
  "AuditLog:trg_audit_log_immutable",
  "AuditLog:trg_audit_log_seal_chain",
  "AuditLog:trg_audit_log_purge_sync",
  "AuditChainState:trg_audit_chain_state_guard",
  "AuditExport:trg_audit_export_immutable",
  "Consultation:trg_consultation_immutable",
  "PrescriptionItem:trg_prescription_item_immutable",
  "ConsultationAmendment:trg_consultation_amendment_immutable",
  "PatientVital:trg_patient_vital_immutable",
  "PatientMergeLog:trg_patient_merge_log_immutable",
  "Payment:trg_payment_immutable",
  "Discharge:trg_discharge_immutable",
  "QueueEvent:trg_queue_event_immutable",
  "DietaryAssessment:trg_dietaryassessment_immutable",
  "CarePlan:trg_careplan_immutable",
  "CarePlanItem:trg_careplanitem_immutable",
  "PhysioYogaAssessment:trg_physioyogaassessment_immutable",
  "MentalHealthNote:trg_mentalhealthnote_immutable",
  "WellnessAssessment:trg_wellnessassessment_immutable",
  "CarePlanReview:trg_careplanreview_immutable",
  "PatientDocument:trg_patientdocument_immutable",
  "GoodsReceipt:trg_goodsreceipt_immutable",
  "PharmacyDispense:trg_pharmacydispense_immutable",
  "LabResult:trg_labresult_immutable",
  "IcuFlowsheetEntry:trg_icuflowsheet_immutable",
  "ImmunizationRecord:trg_immunizationrecord_immutable",
  "ClinicalAlertEvent:trg_clinicalalertevent_immutable",
  "ClinicalIncident:trg_clinicalincident_immutable",
] as const;

const APPEND_ONLY_TABLES = [
  "AuditLog",
  "AuditExport",
  "Consultation",
  "PrescriptionItem",
  "ConsultationAmendment",
  "PatientVital",
  "PatientMergeLog",
  "Payment",
  "Discharge",
  "QueueEvent",
  "DietaryAssessment",
  "CarePlan",
  "CarePlanItem",
  "PhysioYogaAssessment",
  "MentalHealthNote",
  "WellnessAssessment",
  "CarePlanReview",
  "PatientDocument",
  "GoodsReceipt",
  "PharmacyDispense",
  "LabResult",
  "IcuFlowsheetEntry",
  "ImmunizationRecord",
  "ClinicalAlertEvent",
  "ClinicalIncident",
] as const;

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) {
    throw new Error(`INVARIANT VIOLATION: ${message}`);
  }
}

async function main() {
  const [occupiedBeds, activeAdmissions, bills] = await Promise.all([
    prisma.bed.findMany({
      where: { status: "OCCUPIED" },
      include: { admissions: { where: { status: "ADMITTED" }, select: { id: true } } },
    }),
    prisma.admission.findMany({
      where: { status: "ADMITTED" },
      include: { bed: { select: { bedNumber: true, status: true } } },
    }),
    prisma.bill.findMany({
      include: {
        items: { select: { totalPaise: true, quantity: true, unitPricePaise: true } },
        payments: { select: { amountPaise: true, kind: true, reason: true } },
      },
    }),
  ]);

  assert(
    occupiedBeds.length === activeAdmissions.length,
    `Occupied beds (${occupiedBeds.length}) != active admissions (${activeAdmissions.length})`
  );

  for (const bed of occupiedBeds) {
    assert(
      bed.admissions.length === 1,
      `Occupied bed ${bed.bedNumber} has ${bed.admissions.length} active admissions`
    );
  }

  const activePatientIds = new Set<string>();
  for (const adm of activeAdmissions) {
    assert(
      adm.bed.status === "OCCUPIED",
      `Active admission ${adm.id} references bed ${adm.bed.bedNumber} with status ${adm.bed.status}`
    );
    assert(
      !activePatientIds.has(adm.patientId),
      `Patient ${adm.patientId} has duplicate active admission`
    );
    activePatientIds.add(adm.patientId);
  }

  for (const bill of bills) {
    for (const item of bill.items) {
      assert(
        item.totalPaise === item.quantity * item.unitPricePaise,
        `Bill ${bill.billNumber} item total mismatch (${item.totalPaise})`
      );
    }

    for (const p of bill.payments) {
      assert(
        p.kind === "PAYMENT" || (p.reason && p.reason.trim().length >= 5),
        `Bill ${bill.billNumber} REFUND row lacks >=5-char audit reason`
      );
    }

    const expected = calculateBillTotals({
      itemTotalsPaise: bill.items.map((i) => i.totalPaise),
      discountPaise: bill.discountPaise,
      taxRateBps: bill.taxRateBps,
      paymentEntries: bill.payments.map((p) => ({
        amountPaise: p.amountPaise,
        kind: p.kind,
      })),
    });

    assert(
      bill.subtotalPaise === expected.subtotalPaise &&
        bill.taxPaise === expected.taxPaise &&
        bill.grandTotalPaise === expected.grandTotalPaise &&
        bill.amountPaidPaise === expected.amountPaidPaise &&
        bill.balancePaise === expected.balancePaise &&
        bill.paymentStatus === expected.paymentStatus,
      `Bill ${bill.billNumber} stored totals diverge from recomputation`
    );
  }

  // 1. Versioned AuditLog chain (v1 historical + v2 tenant-bound, zero downgrade, strictly monotonic seq)
  let auditVerified = 0;
  let auditV1Count = 0;
  let auditV2Count = 0;
  let cursorSeq: bigint | undefined;
  let expectedPrevHash: string | undefined;
  let expectedPrevVersion: AuditHashVersion | undefined;
  let lastSeq: bigint = 0n;
  let lastHash: string = AUDIT_GENESIS_PREV_HASH;

  while (true) {
    const batch = await prisma.auditLog.findMany({
      where: cursorSeq !== undefined ? { seq: { gt: cursorSeq } } : {},
      orderBy: { seq: "asc" },
      take: 2000,
      select: {
        id: true,
        seq: true,
        organizationId: true,
        facilityId: true,
        hashVersion: true,
        actorUserId: true,
        action: true,
        entityType: true,
        entityId: true,
        details: true,
        prevHash: true,
        recordHash: true,
        createdAt: true,
      },
    });
    if (batch.length === 0) break;

    if (cursorSeq !== undefined) {
      assert(
        batch[0].seq > cursorSeq,
        `AuditLog cross-batch seq regression: ${batch[0].seq} <= ${cursorSeq}`
      );
    }

    const parity = verifyDbAuditChain(
      batch.map((r) => ({
        id: r.id,
        dbSeq: r.seq,
        organizationId: r.organizationId,
        facilityId: r.facilityId,
        hashVersion: r.hashVersion === 2 ? 2 : 1,
        actorUserId: r.actorUserId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        details: r.details,
        createdAt: r.createdAt,
        dbPrevHash: r.prevHash,
        dbRecordHash: r.recordHash,
      })),
      {
        requireContiguousLinks: true,
        disallowVersionDowngrade: true,
        ...(expectedPrevHash !== undefined ? { expectedInitialPrevHash: expectedPrevHash } : {}),
        ...(expectedPrevVersion !== undefined ? { expectedInitialVersion: expectedPrevVersion } : {}),
      }
    );
    assert(parity.ok, `AuditLog trigger hash parity failed: ${parity.errors.join("; ")}`);

    for (const r of batch) {
      if (r.hashVersion === 2) auditV2Count += 1;
      else auditV1Count += 1;
    }

    auditVerified += parity.verifiedCount;
    const tail = batch[batch.length - 1];
    cursorSeq = tail.seq;
    lastSeq = tail.seq;
    lastHash = tail.recordHash;
    expectedPrevHash = tail.recordHash;
    expectedPrevVersion = tail.hashVersion === 2 ? 2 : 1;
    if (batch.length < 2000) break;
  }

  // 2. AuditChainState singleton & monotonic high-water sequence consistency
  const chainStateRows = await prisma.$queryRaw<
    Array<{ id: number; lastSeq: bigint; highWaterSeq: bigint; lastHash: string }>
  >`
    SELECT "id", "lastSeq", "highWaterSeq", "lastHash"
    FROM public."AuditChainState"
    WHERE "id" = 1
  `;
  assert(chainStateRows.length === 1, "AuditChainState singleton (id=1) missing");
  const chainState = chainStateRows[0];
  assert(
    chainState.lastSeq === lastSeq,
    `AuditChainState.lastSeq (${chainState.lastSeq}) != live AuditLog tail (${lastSeq})`
  );
  assert(
    chainState.lastHash === lastHash,
    `AuditChainState.lastHash (${chainState.lastHash}) != live AuditLog tail (${lastHash})`
  );
  assert(
    chainState.highWaterSeq >= chainState.lastSeq,
    `AuditChainState.highWaterSeq (${chainState.highWaterSeq}) < lastSeq (${chainState.lastSeq})`
  );

  const seqStateRows = await prisma.$queryRaw<Array<{ last_value: bigint; is_called: boolean }>>`
    SELECT last_value, is_called FROM public."AuditLog_seq_seq"
  `;
  assert(seqStateRows.length === 1, "AuditLog_seq_seq missing");
  const seqEffective = seqStateRows[0].is_called
    ? seqStateRows[0].last_value
    : seqStateRows[0].last_value - 1n;
  assert(
    seqEffective >= chainState.highWaterSeq,
    `AuditLog_seq_seq (${seqEffective}) rewound below highWaterSeq (${chainState.highWaterSeq})`
  );

  // 3. Reconcile all COMPLETE AuditExport checkpoints (v1 historical & v2 tenant-bound)
  const exportsList = await prisma.auditExport.findMany({
    where: { status: "COMPLETE" },
    orderBy: [{ fromSeq: "asc" }, { lastSeq: "asc" }],
  });
  const byLastSeq = new Map<string, string>();
  for (const exp of exportsList) {
    if (exp.lastSeq === null || exp.lastRecordHash === null) {
      assert(exp.recordCount === 0, `Non-empty AuditExport ${exp.id} missing lastSeq/lastRecordHash`);
      continue;
    }
    const prevAnchor =
      exp.fromSeq !== null
        ? byLastSeq.get(`${exp.organizationId}:${exp.facilityId}:${exp.fromSeq.toString()}`)
        : undefined;
    assert(
      exp.fromSeq === null || prevAnchor !== undefined,
      `AuditExport ${exp.id} missing prior checkpoint anchor for fromSeq=${exp.fromSeq}`
    );

    const slice = await prisma.auditLog.findMany({
      where: {
        organizationId: exp.organizationId,
        facilityId: exp.facilityId,
        seq: {
          ...(exp.fromSeq !== null ? { gt: exp.fromSeq } : {}),
          lte: exp.lastSeq,
        },
      },
      orderBy: [{ seq: "asc" }],
      select: {
        id: true,
        seq: true,
        organizationId: true,
        facilityId: true,
        hashVersion: true,
        actorUserId: true,
        action: true,
        entityType: true,
        entityId: true,
        details: true,
        createdAt: true,
      },
    });
    assert(
      slice.length === exp.recordCount,
      `AuditExport ${exp.id} count mismatch: recorded=${exp.recordCount}, actual=${slice.length}`
    );

    const expVersion: AuditHashVersion = exp.hashVersion === 2 ? 2 : 1;
    const rebuilt = buildAuditExportBundle(
      slice.map((r) => ({
        id: r.id,
        dbSeq: BigInt(r.seq),
        organizationId: r.organizationId,
        facilityId: r.facilityId,
        hashVersion: expVersion,
        actorUserId: r.actorUserId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        details: r.details,
        createdAt: r.createdAt,
      })),
      {
        exportId: exp.id,
        ordering: "seq ASC",
        startSeq: exp.startSeq,
        chainStartAnchor: prevAnchor,
        hashVersion: expVersion,
        signing: { mode: "unsigned" },
      }
    );
    assert(
      rebuilt.manifest.integrity.lastRecordHash === exp.lastRecordHash,
      `AuditExport ${exp.id} hash mismatch at lastSeq=${exp.lastSeq}`
    );
    byLastSeq.set(`${exp.organizationId}:${exp.facilityId}:${exp.lastSeq.toString()}`, exp.lastRecordHash);
  }

  // 4. Phase 17 / 17.1 / 17.2 domain & cross-tenant integrity checks
  const [domainChecks] = await prisma.$queryRaw<
    Array<{
      qt_appt_drift: bigint;
      stale_current_tok: bigint;
      slot_tok_drift: bigint;
      bad_merges: bigint;
      bad_waitlist: bigint;
      bad_notifications: bigint;
      cross_tenant_refs: bigint;
    }>
  >`
    SELECT
      (SELECT count(*) FROM "QueueToken" qt
       JOIN "Appointment" a ON a."id" = qt."appointmentId"
       WHERE (qt."status" = 'COMPLETED' AND a."status" <> 'COMPLETED')
          OR (a."status" = 'COMPLETED' AND qt."status" NOT IN ('COMPLETED', 'CANCELLED', 'NO_SHOW'))
          OR (a."status" = 'CANCELLED' AND qt."status" NOT IN ('CANCELLED', 'NO_SHOW'))
      ) AS qt_appt_drift,
      (SELECT count(*) FROM "QueueSession" qs
       JOIN "QueueToken" qt ON qt."id" = qs."currentTokenId"
       WHERE qt."status" IN ('COMPLETED', 'CANCELLED', 'NO_SHOW')
      ) AS stale_current_tok,
      (SELECT count(*) FROM "SlotInstance" s
       WHERE (s."onsiteBooked" + s."followupBooked" + s."remoteBooked" + s."sharedBooked") > s."effectiveCapacity"
          OR (s."onsiteBooked" + s."followupBooked" + s."remoteBooked" + s."sharedBooked") <> (
               SELECT count(*) FROM "QueueToken" qt
               WHERE qt."slotId" = s."id" AND qt."status" NOT IN ('CANCELLED', 'NO_SHOW')
             )
      ) AS slot_tok_drift,
      (SELECT count(*) FROM "Patient" p
       JOIN "Patient" t ON t."id" = p."mergedIntoPatientId"
       WHERE p."id" = t."id"
          OR t."mergedIntoPatientId" IS NOT NULL
          OR p."organizationId" <> t."organizationId"
          OR p."facilityId" <> t."facilityId"
      ) AS bad_merges,
      (SELECT count(*) FROM "WaitlistEntry"
       WHERE ("status" = 'ACCEPTED' AND "acceptedAppointmentId" IS NULL)
          OR ("status" = 'OFFERED' AND ("offeredSlotId" IS NULL OR "offerExpiresAt" IS NULL))
      ) AS bad_waitlist,
      (SELECT count(*) FROM "NotificationDelivery"
       WHERE ("status" = 'DEAD_LETTER' AND ("deadLetteredAt" IS NULL OR "attempts" < "maxAttempts"))
          OR ("status" = 'SENT' AND "sentAt" IS NULL)
      ) AS bad_notifications,
      (
        (SELECT count(*) FROM "Appointment" a JOIN "Patient" p ON p."id" = a."patientId"
         WHERE a."organizationId" <> p."organizationId" OR a."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "Consultation" c JOIN "Patient" p ON p."id" = c."patientId"
         WHERE c."organizationId" <> p."organizationId" OR c."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "Admission" a JOIN "Patient" p ON p."id" = a."patientId"
         WHERE a."organizationId" <> p."organizationId" OR a."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "Bill" b JOIN "Patient" p ON p."id" = b."patientId"
         WHERE b."organizationId" <> p."organizationId" OR b."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "Payment" pay JOIN "Bill" b ON b."id" = pay."billId"
         WHERE pay."organizationId" <> b."organizationId" OR pay."facilityId" <> b."facilityId") +
        (SELECT count(*) FROM "QueueToken" qt JOIN "Patient" p ON p."id" = qt."patientId"
         WHERE qt."organizationId" <> p."organizationId" OR qt."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "WaitlistEntry" wl JOIN "Patient" p ON p."id" = wl."patientId"
         WHERE wl."organizationId" <> p."organizationId" OR wl."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "PatientAllergy" pa JOIN "Patient" p ON p."id" = pa."patientId"
         WHERE pa."organizationId" <> p."organizationId" OR pa."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "PatientVital" pv JOIN "Patient" p ON p."id" = pv."patientId"
         WHERE pv."organizationId" <> p."organizationId" OR pv."facilityId" <> p."facilityId") +
        (SELECT count(*) FROM "PatientMergeLog" ml JOIN "Patient" s ON s."id" = ml."sourcePatientId" JOIN "Patient" t ON t."id" = ml."targetPatientId"
         WHERE ml."organizationId" <> s."organizationId" OR ml."facilityId" <> s."facilityId"
            OR ml."organizationId" <> t."organizationId" OR ml."facilityId" <> t."facilityId")
      ) AS cross_tenant_refs
  `;
  assert(domainChecks.qt_appt_drift === 0n, `QueueToken/Appointment status drift count=${domainChecks.qt_appt_drift}`);
  assert(domainChecks.stale_current_tok === 0n, `QueueSession.currentTokenId pointing to finalized token count=${domainChecks.stale_current_tok}`);
  assert(domainChecks.slot_tok_drift === 0n, `SlotInstance capacity/token count drift count=${domainChecks.slot_tok_drift}`);
  assert(domainChecks.bad_merges === 0n, `Invalid/chained/cross-tenant Patient merge count=${domainChecks.bad_merges}`);
  assert(domainChecks.bad_waitlist === 0n, `Corrupt WaitlistEntry state count=${domainChecks.bad_waitlist}`);
  assert(domainChecks.bad_notifications === 0n, `Corrupt NotificationDelivery state count=${domainChecks.bad_notifications}`);
  assert(domainChecks.cross_tenant_refs === 0n, `Cross-tenant FK mismatch count=${domainChecks.cross_tenant_refs}`);

  // 5. ENABLE+FORCE RLS coverage on all 55 tenant tables
  const [rlsRows, policyRows, triggerRows, himsAppRoleRows] = await Promise.all([
    prisma.$queryRaw<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>>`
      SELECT c.relname::text AS relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
    `,
    prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename::text AS tablename
      FROM pg_policies
      WHERE schemaname = 'public'
    `,
    prisma.$queryRaw<Array<{ relname: string; tgname: string; tgenabled: string }>>`
      SELECT c.relname::text AS relname, t.tgname::text AS tgname, t.tgenabled::text AS tgenabled
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal
    `,
    prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') AS exists
    `,
  ]);

  const rlsMap = new Map(rlsRows.map((r) => [r.relname, r]));
  const policyCount = new Map<string, number>();
  for (const p of policyRows) {
    policyCount.set(p.tablename, (policyCount.get(p.tablename) ?? 0) + 1);
  }
  for (const tbl of REQUIRED_RLS_TABLES) {
    const row = rlsMap.get(tbl);
    assert(row?.relrowsecurity && row?.relforcerowsecurity, `RLS disabled or unforced on "${tbl}"`);
    assert((policyCount.get(tbl) ?? 0) >= 1, `Missing RLS policy on "${tbl}"`);
  }

  // 6. Enabled append-only & chain triggers + hims_app zero mutation grants
  const trigMap = new Map(triggerRows.map((t) => [`${t.relname}:${t.tgname}`, t.tgenabled]));
  for (const trig of APPEND_ONLY_TRIGGERS) {
    const state = trigMap.get(trig);
    assert(state === "O" || state === "A", `Trigger "${trig}" missing or disabled (state=${state ?? "missing"})`);
  }

  if (himsAppRoleRows[0]?.exists) {
    const badGrants = await prisma.$queryRaw<Array<{ table_name: string; privilege_type: string }>>`
      SELECT table_name::text AS table_name, privilege_type::text AS privilege_type
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND grantee = 'hims_app'
        AND table_name = ANY(${[...APPEND_ONLY_TABLES]}::text[])
        AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
    `;
    assert(badGrants.length === 0, `hims_app holds prohibited grants on append-only tables: ${JSON.stringify(badGrants)}`);
  }

  console.log(
    `INVARIANTS OK: ${occupiedBeds.length} occupied bed(s) == ${activeAdmissions.length} active admission(s); ${bills.length} bill(s); ${auditVerified} AuditLog hash(es) (v1=${auditV1Count}, v2=${auditV2Count}, hwm=${chainState.highWaterSeq}); ${exportsList.length} COMPLETE AuditExport checkpoint(s); ${REQUIRED_RLS_TABLES.length} forced-RLS tables; ${APPEND_ONLY_TRIGGERS.length} enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
