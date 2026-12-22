import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  buildAuditExportBundle,
  computeDbAuditRecordHash,
  verifyAuditExportBundle,
  verifyDbAuditChain,
} from "@/lib/audit-export";
import { hashPassword } from "@/lib/password";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgId = `org_p173b_${tag}`;
const facId = `fac_p173b_${tag}`;
const depId = `dep_p173b_${tag}`;

let adminId = "";
let docId = "";
let pat1Id = "";
let pat2Id = "";
let consultId = "";
let rxItemId = "";
let amendId = "";
let vitalId = "";
let mergeLogId = "";
let paymentId = "";
let dischargeId = "";
let queueEventId = "";
let auditExportId = "";
let billId = "";
let admissionId = "";
let bedId = "";
let wardId = "";
let apptId = "";
let slotId = "";
let qsId = "";
let tokenId = "";

const createdAuditIds: string[] = [];

async function withTenant<T>(
  client: PrismaClient,
  fn: (tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]) => Promise<T>
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${orgId}, true),
        set_config('app.current_facility_id', ${facId}, true)
    `;
    return fn(tx);
  });
}

async function expectSqlReject(fn: () => Promise<unknown>, pattern: RegExp) {
  let caught: unknown;
  try {
    await fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeTruthy();
  const text = String(caught) + " " + JSON.stringify(caught, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  expect(text).toMatch(pattern);
}

describe("Phase 17.3-B — Audit Integrity v2, Sequence Rewind Guard & Append-Only Ledgers", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReader = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;
    if (!explicitApp || !explicitReader) {
      throw new Error("Set PG_APP_TEST_DATABASE_URL and PG_AUDIT_READER_TEST_DATABASE_URL");
    }
    appPrisma = createPgPrismaClient(explicitApp, { max: 8, connectionTimeoutMillis: 5_000 });
    auditReaderPrisma = createPgPrismaClient(explicitReader, { max: 2, connectionTimeoutMillis: 5_000 });

    const pwHash = await hashPassword("P173BTest@123");
    const todayLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: orgId, slug: `p173b-${tag}`, name: "P17.3-B Audit Org" } });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: `P3B${tag.slice(0, 4).toUpperCase()}`, name: "P17.3-B Facility", timezone: "Asia/Kolkata" },
      });
      await tx.department.create({
        data: { id: depId, organizationId: orgId, facilityId: facId, code: "AUD", name: "Audit Dept" },
      });
      const adm = await tx.user.create({
        data: { name: "P173B Admin", email: `p173b.adm.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      adminId = adm.id;
      await tx.facilityMembership.create({
        data: { userId: adm.id, organizationId: orgId, facilityId: facId, role: "ADMIN" },
      });
      const doc = await tx.doctor.create({
        data: {
          organizationId: orgId, facilityId: facId, departmentId: depId,
          name: "Dr. Ledger", department: "Audit Dept", speciality: "IM",
          phone: "+91-9000500001", email: `p173b.dr.${tag}@hims.test`, availability: "Mon-Fri",
        },
      });
      docId = doc.id;
      const p1 = await tx.patient.create({
        data: {
          organizationId: orgId, facilityId: facId, uhid: `P173B-${tag}-1`, fullName: "Audit Pat One",
          ageYears: 40, gender: "FEMALE", phone: "+91-9811500001", address: "Audit St",
          emergencyContactName: "Kin", emergencyContactPhone: "+91-9811599991",
        },
      });
      const p2 = await tx.patient.create({
        data: {
          organizationId: orgId, facilityId: facId, uhid: `P173B-${tag}-2`, fullName: "Audit Pat Two",
          ageYears: 41, gender: "MALE", phone: "+91-9811500002", address: "Audit St",
          emergencyContactName: "Kin", emergencyContactPhone: "+91-9811599992",
        },
      });
      pat1Id = p1.id;
      pat2Id = p2.id;

      const ward = await tx.ward.create({
        data: { organizationId: orgId, facilityId: facId, name: `Ward-${tag}`, type: "GENERAL", dailyRatePaise: 100000 },
      });
      wardId = ward.id;
      const bed = await tx.bed.create({
        data: { organizationId: orgId, facilityId: facId, wardId: ward.id, roomNumber: "101", bedNumber: `B-${tag}`, type: "GENERAL", status: "AVAILABLE", dailyRatePaise: 100000 },
      });
      bedId = bed.id;
      const admRec = await tx.admission.create({
        data: { organizationId: orgId, facilityId: facId, patientId: p1.id, attendingDoctorId: doc.id, bedId: bed.id, department: "Audit Dept", reason: "Obs", status: "DISCHARGED", createdById: adm.id },
      });
      admissionId = admRec.id;
      const dis = await tx.discharge.create({
        data: { organizationId: orgId, facilityId: facId, admissionId: admRec.id, dischargedById: adm.id, diagnosis: "Stable", summary: "Recovered", advice: "Rest" },
      });
      dischargeId = dis.id;
      const bill = await tx.bill.create({
        data: {
          organizationId: orgId, facilityId: facId, billNumber: `BILL-P173B-${tag}`, patientId: p1.id,
          subtotalPaise: 50000, discountPaise: 0, taxRateBps: 0, taxPaise: 0, grandTotalPaise: 50000,
          amountPaidPaise: 50000, balancePaise: 0, paymentStatus: "PAID",
        },
      });
      billId = bill.id;
      const pay = await tx.payment.create({
        data: { organizationId: orgId, facilityId: facId, billId: bill.id, kind: "PAYMENT", amountPaise: 50000, mode: "CASH", recordedById: adm.id },
      });
      paymentId = pay.id;

      const slot = await tx.slotInstance.create({
        data: {
          organizationId: orgId, facilityId: facId, departmentId: depId, doctorId: doc.id,
          serviceDateLocal: todayLocal, timezone: "Asia/Kolkata",
          startAt: new Date("2026-12-28T04:00:00.000Z"), endAt: new Date("2026-12-28T04:30:00.000Z"),
          effectiveCapacity: 2, onsiteQuota: 2, followupQuota: 0, remoteQuota: 0, onsiteBooked: 1,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"), status: "OPEN",
        },
      });
      slotId = slot.id;
      const qs = await tx.queueSession.create({
        data: { organizationId: orgId, facilityId: facId, departmentId: depId, doctorId: doc.id, serviceDateLocal: todayLocal, timezone: "Asia/Kolkata", tokenPrefix: "AUD", lastTokenSeq: 1 },
      });
      qsId = qs.id;
      const appt = await tx.appointment.create({
        data: { organizationId: orgId, facilityId: facId, departmentId: depId, patientId: p1.id, doctorId: doc.id, slotId: slot.id, department: "Audit Dept", scheduledAt: slot.startAt, reason: "Ledger test", status: "COMPLETED", createdById: adm.id },
      });
      apptId = appt.id;
      const tok = await tx.queueToken.create({
        data: {
          organizationId: orgId, facilityId: facId, departmentId: depId, doctorId: doc.id,
          queueSessionId: qs.id, slotId: slot.id, appointmentId: appt.id, patientId: p1.id,
          tokenSeq: 1, tokenDisplay: "AUD-001", accessCodeHash: createHash("sha256").update(`tok_${tag}`).digest("hex"),
          channel: "RECEPTION", visitType: "NEW", priorityBand: "ONSITE", effectiveQuotaBucket: "ONSITE", status: "COMPLETED",
        },
      });
      tokenId = tok.id;
      const qe = await tx.queueEvent.create({
        data: { organizationId: orgId, facilityId: facId, queueSessionId: qs.id, tokenId: tok.id, eventType: "COMPLETED", fromStatus: "IN_CONSULTATION", toStatus: "COMPLETED", actorUserId: adm.id },
      });
      queueEventId = qe.id;

      const con = await tx.consultation.create({
        data: {
          organizationId: orgId, facilityId: facId, appointmentId: appt.id, patientId: p1.id, doctorId: doc.id,
          authoredByUserId: adm.id, symptoms: "Fever", diagnosis: "Viral", notes: "Initial", advice: "Rest",
          prescriptions: { create: [{ organizationId: orgId, facilityId: facId, medicineName: "Paracetamol", dosage: "500mg", frequency: "TDS", duration: "3d" }] },
        },
        include: { prescriptions: true },
      });
      consultId = con.id;
      rxItemId = con.prescriptions[0].id;
      const amend = await tx.consultationAmendment.create({
        data: { organizationId: orgId, facilityId: facId, consultationId: con.id, authorUserId: adm.id, amendmentText: "Added hydration guidance", reason: "Clarification" },
      });
      amendId = amend.id;
      const vit = await tx.patientVital.create({
        data: { organizationId: orgId, facilityId: facId, patientId: p1.id, spo2Pct: 98, unitMap: { spo2Pct: "%" }, criticalFlag: "NORMAL", alerts: [], recordedById: adm.id },
      });
      vitalId = vit.id;
      const ml = await tx.patientMergeLog.create({
        data: { organizationId: orgId, facilityId: facId, eventType: "MERGE", sourcePatientId: p2.id, targetPatientId: p1.id, reason: "Synthetic audit ledger test", mergedById: adm.id },
      });
      mergeLogId = ml.id;
      const exp = await tx.auditExport.create({
        data: { organizationId: orgId, facilityId: facId, actorUserId: adm.id, mode: "unsigned", recordCount: 0, totalRecords: 0, truncated: false, startSeq: 0, hashVersion: 2, status: "COMPLETE" },
      });
      auditExportId = exp.id;
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        if (createdAuditIds.length > 0) {
          await tx.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } });
        }
        await tx.auditExport.deleteMany({ where: { id: auditExportId } });
        await tx.patientMergeLog.deleteMany({ where: { id: mergeLogId } });
        await tx.patientVital.deleteMany({ where: { id: vitalId } });
        await tx.consultationAmendment.deleteMany({ where: { id: amendId } });
        await tx.prescriptionItem.deleteMany({ where: { id: rxItemId } });
        await tx.consultation.deleteMany({ where: { id: consultId } });
        await tx.queueEvent.deleteMany({ where: { id: queueEventId } });
        await tx.queueToken.deleteMany({ where: { id: tokenId } });
        await tx.appointment.deleteMany({ where: { id: apptId } });
        await tx.queueSession.deleteMany({ where: { id: qsId } });
        await tx.slotInstance.deleteMany({ where: { id: slotId } });
        await tx.payment.deleteMany({ where: { id: paymentId } });
        await tx.bill.deleteMany({ where: { id: billId } });
        await tx.discharge.deleteMany({ where: { id: dischargeId } });
        await tx.admission.deleteMany({ where: { id: admissionId } });
        await tx.bed.deleteMany({ where: { id: bedId } });
        await tx.ward.deleteMany({ where: { id: wardId } });
        await tx.patient.deleteMany({ where: { id: { in: [pat1Id, pat2Id] } } });
        await tx.doctor.deleteMany({ where: { id: docId } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgId } });
        await tx.user.deleteMany({ where: { id: adminId } });
        await tx.department.deleteMany({ where: { id: depId } });
        await tx.facility.deleteMany({ where: { id: facId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      });
    } finally {
      await appPrisma.$disconnect();
      await auditReaderPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. stamps v2 tenant-bound hashes on new inserts, preserves historical v1 tip linkage, and blocks seq/version spoofing", async () => {
    const stateBefore = await ownerPrisma.$queryRaw<Array<{ lastSeq: bigint; highWaterSeq: bigint; lastHash: string }>>`
      SELECT "lastSeq", "highWaterSeq", "lastHash" FROM public."AuditChainState" WHERE "id" = 1
    `;
    const prevTip = stateBefore[0];

    const firstId = `aud_v2_first_${tag}`;
    createdAuditIds.push(firstId);
    // Explicit seq insert is blocked by GENERATED ALWAYS AS IDENTITY (428C9)
    await expectSqlReject(
      () =>
        withTenant(appPrisma, (tx) =>
          tx.auditLog.create({
            data: {
              id: `aud_seq_spoof_${tag}`,
              seq: 1n,
              organizationId: orgId,
              facilityId: facId,
              actorUserId: adminId,
              action: "AUDIT_V2_SEQ_SPOOF",
              entityType: "Patient",
              entityId: pat1Id,
              details: { spoof: true },
            },
          })
        ),
      /428C9|non-DEFAULT/i
    );

    // Attempt to spoof hashVersion=1, prevHash, and recordHash as hims_app -> trigger overwrites all three!
    await withTenant(appPrisma, (tx) =>
      tx.auditLog.create({
        data: {
          id: firstId,
          hashVersion: 1,
          organizationId: orgId,
          facilityId: facId,
          actorUserId: adminId,
          action: "AUDIT_V2_SPOOF_CHECK",
          entityType: "Patient",
          entityId: pat1Id,
          details: { z: 1, aa: "₹500", nested: { b: true, a: null } },
          prevHash: "a".repeat(64),
          recordHash: "b".repeat(64),
        },
      })
    );

    const inserted = await ownerPrisma.auditLog.findUniqueOrThrow({ where: { id: firstId } });
    expect(inserted.hashVersion).toBe(2);
    expect(inserted.seq > prevTip.highWaterSeq).toBe(true);
    expect(inserted.prevHash).toBe(prevTip.lastHash);

    const expectedV2Hash = computeDbAuditRecordHash(
      {
        id: inserted.id,
        dbSeq: inserted.seq,
        organizationId: inserted.organizationId,
        facilityId: inserted.facilityId,
        hashVersion: 2,
        actorUserId: inserted.actorUserId,
        action: inserted.action,
        entityType: inserted.entityType,
        entityId: inserted.entityId,
        details: inserted.details,
        createdAt: inserted.createdAt,
      },
      inserted.prevHash
    );
    expect(inserted.recordHash).toBe(expectedV2Hash);

    // Offline v2 export bundle verification & tenant-tamper rejection
    const bundle = buildAuditExportBundle(
      [
        {
          id: inserted.id,
          dbSeq: inserted.seq,
          organizationId: inserted.organizationId,
          facilityId: inserted.facilityId,
          hashVersion: 2,
          actorUserId: inserted.actorUserId,
          action: inserted.action,
          entityType: inserted.entityType,
          entityId: inserted.entityId,
          details: inserted.details,
          createdAt: inserted.createdAt,
        },
      ],
      { exportId: `v2-${tag}`, ordering: "seq ASC", chainStartAnchor: inserted.prevHash, hashVersion: 2, signing: { mode: "unsigned" } }
    );
    expect(
      verifyAuditExportBundle({
        jsonlContent: bundle.jsonlContent,
        manifest: bundle.manifest,
        allowUnsigned: true,
        allowPartialChain: true,
      }).valid
    ).toBe(true);
    expect(
      verifyAuditExportBundle({
        jsonlContent: bundle.jsonlContent.replace(facId, `${facId}-x`),
        manifest: bundle.manifest,
        allowUnsigned: true,
        allowPartialChain: true,
      }).valid
    ).toBe(false);
  });

  it("2. prevents AuditChainState rewind, exported/middle AuditLog deletion, and sequence reuse across concurrent inserts", async () => {
    // 2a. AuditChainState guard blocks DELETE & highWaterSeq rewind even for neondb_owner
    await expectSqlReject(
      () => ownerPrisma.$executeRaw`DELETE FROM public."AuditChainState" WHERE "id" = 1`,
      /42501|cannot be deleted/i
    );
    await expectSqlReject(
      () => ownerPrisma.$executeRaw`UPDATE public."AuditChainState" SET "highWaterSeq" = 0 WHERE "id" = 1`,
      /23514|cannot rewind/i
    );

    // 2b. Owner cannot DELETE exported row (seq <= max exported) or non-tail middle row even with allow_audit_purge = 'on'
    const maxExported = await ownerPrisma.auditExport.aggregate({
      where: { status: "COMPLETE" },
      _max: { lastSeq: true },
    });
    const seq1Row = await ownerPrisma.auditLog.findUnique({
      where: { seq: 1n },
      select: { seq: true },
    });
    if (seq1Row && (maxExported._max.lastSeq ?? 0n) >= 1n) {
      await expectSqlReject(
        () =>
          ownerPrisma.$transaction(async (tx) => {
            await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
            await tx.$executeRaw`DELETE FROM public."AuditLog" WHERE "seq" = 1`;
          }),
        /42501|AuditExport checkpoint|non-tail/i
      );
    }

    // Always test non-tail deletion rejection deterministically (works on both fresh CI DBs and retained dev DBs)
    const mid1Id = `aud_v2_mid1_${tag}`;
    const mid2Id = `aud_v2_mid2_${tag}`;
    await withTenant(appPrisma, async (tx) => {
      await tx.auditLog.create({
        data: {
          id: mid1Id, organizationId: orgId, facilityId: facId, actorUserId: adminId,
          action: "AUDIT_TEMP_MID1", entityType: "Patient", entityId: pat1Id, details: { temp: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          id: mid2Id, organizationId: orgId, facilityId: facId, actorUserId: adminId,
          action: "AUDIT_TEMP_MID2", entityType: "Patient", entityId: pat1Id, details: { temp: 2 },
        },
      });
    });
    await expectSqlReject(
      () =>
        ownerPrisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
          await tx.$executeRaw`DELETE FROM public."AuditLog" WHERE "id" = ${mid1Id}`;
        }),
      /42501|non-tail deletion/i
    );
    await ownerPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
      await tx.$executeRaw`DELETE FROM public."AuditLog" WHERE "id" IN (${mid1Id}, ${mid2Id})`;
    });

    // 2c. Tail purge keeps highWaterSeq monotonic — next insert MUST NOT reuse deleted seq!
    const tempId = `aud_v2_tail_${tag}`;
    await withTenant(appPrisma, (tx) =>
      tx.auditLog.create({
        data: {
          id: tempId, organizationId: orgId, facilityId: facId, actorUserId: adminId,
          action: "AUDIT_TEMP_TAIL", entityType: "Patient", entityId: pat1Id, details: { temp: true },
        },
      })
    );
    const tempRow = await ownerPrisma.auditLog.findUniqueOrThrow({ where: { id: tempId } });
    await ownerPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
      await tx.auditLog.delete({ where: { id: tempId } });
    });

    const afterPurgeState = await ownerPrisma.$queryRaw<Array<{ highWaterSeq: bigint }>>`
      SELECT "highWaterSeq" FROM public."AuditChainState" WHERE "id" = 1
    `;
    expect(afterPurgeState[0].highWaterSeq >= tempRow.seq).toBe(true);

    // 2d. 8-way concurrent hims_app barrier inserts: zero seq reuse, strictly > tempRow.seq, contiguous v2 chain
    const batchIds = Array.from({ length: 8 }, (_, i) => `aud_v2_c_${i}_${tag}`);
    createdAuditIds.push(...batchIds);
    await runWithBarrier(
      batchIds.map((id, i) => () =>
        withTenant(appPrisma, (tx) =>
          tx.auditLog.create({
            data: {
              id, organizationId: orgId, facilityId: facId,
              actorUserId: i % 2 === 0 ? adminId : null,
              action: `AUDIT_V2_CONC_${i}`, entityType: "Bill", entityId: billId, details: { i, tag },
            },
          })
        )
      )
    );
    const batchRows = await ownerPrisma.auditLog.findMany({
      where: { id: { in: batchIds } },
      orderBy: { seq: "asc" },
    });
    expect(batchRows).toHaveLength(8);
    expect(batchRows[0].seq > tempRow.seq).toBe(true);
    expect(batchRows.every((r) => r.hashVersion === 2)).toBe(true);
    const parity = verifyDbAuditChain(
      batchRows.map((r) => ({
        id: r.id,
        dbSeq: r.seq,
        organizationId: r.organizationId,
        facilityId: r.facilityId,
        hashVersion: 2,
        actorUserId: r.actorUserId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        details: r.details,
        createdAt: r.createdAt,
        dbPrevHash: r.prevHash,
        dbRecordHash: r.recordHash,
      })),
      { requireContiguousLinks: true, disallowVersionDowngrade: true }
    );
    expect(parity, parity.errors.join("; ")).toEqual({ ok: true, verifiedCount: 8, errors: [] });
  });

  it("3. enforces append-only triggers on all 9 clinical/payment/merge/export ledgers (including owner UPDATE & plain DELETE)", async () => {
    const cases: Array<{ table: string; col: string; id: string; setSql: string }> = [
      { table: "AuditExport", col: "mode", id: auditExportId, setSql: "'tampered'" },
      { table: "Consultation", col: "diagnosis", id: consultId, setSql: "'tampered'" },
      { table: "PrescriptionItem", col: "dosage", id: rxItemId, setSql: "'9999mg'" },
      { table: "ConsultationAmendment", col: "reason", id: amendId, setSql: "'tampered'" },
      { table: "PatientVital", col: "spo2Pct", id: vitalId, setSql: "50" },
      { table: "PatientMergeLog", col: "reason", id: mergeLogId, setSql: "'tampered reason'" },
      { table: "Payment", col: "amountPaise", id: paymentId, setSql: "1" },
      { table: "Discharge", col: "diagnosis", id: dischargeId, setSql: "'tampered'" },
      { table: "QueueEvent", col: "reason", id: queueEventId, setSql: "'tampered'" },
    ];

    for (const c of cases) {
      // Owner UPDATE rejected even WITH hims.allow_audit_purge = 'on'!
      await expectSqlReject(
        () =>
          ownerPrisma.$transaction(async (tx) => {
            await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
            await tx.$executeRawUnsafe(`UPDATE public."${c.table}" SET "${c.col}" = ${c.setSql} WHERE "id" = '${c.id}'`);
          }),
        /42501|append-only/i
      );

      // Owner plain DELETE (without purge GUC) rejected!
      await expectSqlReject(
        () => ownerPrisma.$executeRawUnsafe(`DELETE FROM public."${c.table}" WHERE "id" = '${c.id}'`),
        /42501|append-only/i
      );
    }

    // hims_app DELETE rejected even WITH hims.allow_audit_purge = 'on'
    for (const tbl of ["Payment", "Consultation", "PatientMergeLog", "AuditExport"]) {
      await expectSqlReject(
        () =>
          withTenant(appPrisma, async (tx) => {
            await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
            await tx.$executeRawUnsafe(`DELETE FROM public."${tbl}" WHERE 1 = 0`);
          }),
        /42501|permission denied|append-only/i
      );
    }

    // hims_audit_reader cannot EXECUTE any chain/append-only trigger helper directly
    for (const fn of ["audit_log_seal_chain", "audit_log_purge_sync", "guard_audit_chain_state", "prevent_append_only_mutation"]) {
      await expectSqlReject(
        () => auditReaderPrisma.$queryRawUnsafe(`SELECT public.${fn}()`),
        /42501|permission denied/i
      );
    }
  });
});
