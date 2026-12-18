import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "@/lib/prisma";
import { createPatient } from "@/services/patient-service";
import { createAdmission } from "@/services/ward-admission-service";
import {
  addBillItem,
  computePaymentRequestHash,
  deleteBillItem,
  recordPaymentWithStatus,
  updateBillAdjustments,
  updateBillItem,
} from "@/services/billing-service";
import { processDischarge } from "@/services/discharge-service";
import { exportAuditLogsSnapshot } from "@/services/dashboard-service";
import {
  computeManifestCoreDigest,
  sha256Hex,
  verifyAuditExportBundle,
  verifyPageSet,
} from "@/lib/audit-export";
import type { AuthenticatedUser } from "@/lib/rbac";
import { DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const prisma = createTestPrismaClient();

let adminActor!: AuthenticatedUser;
let receptionActor!: AuthenticatedUser;
let doctorId!: string;
let department!: string;

const createdWardIds: string[] = [];
const createdBedIds: string[] = [];
const createdPatientIds: string[] = [];
const createdAdmissionIds: string[] = [];
const createdBillIds: string[] = [];
const createdDischargeIds: string[] = [];
let testStartIso = new Date().toISOString();

describe("Batch 1 (B1.1–B1.5) — Real PostgreSQL Correctness, Recovery, Financial Guards & Sequences", () => {
  beforeAll(async () => {
    testStartIso = new Date().toISOString();

    const [adminUser, recUser, doc] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email: "admin@hims.demo" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "reception@hims.demo" } }),
      prisma.doctor.findFirstOrThrow({ where: { active: true } }),
    ]);

    adminActor = {
      id: adminUser.id,
      name: adminUser.name,
      email: adminUser.email,
      role: "ADMIN",
      active: true,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    receptionActor = {
      id: recUser.id,
      name: recUser.name,
      email: recUser.email,
      role: "RECEPTION",
      active: true,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    doctorId = doc.id;
    department = doc.department;
  }, 60_000);

  afterAll(async () => {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditExport.deleteMany({
          where: { createdAt: { gte: new Date(testStartIso) } },
        });
        await tx.auditLog.deleteMany({
          where: {
            createdAt: { gte: new Date(testStartIso) },
            OR: [
              { entityId: { in: [...createdPatientIds, ...createdAdmissionIds, ...createdBillIds, ...createdDischargeIds] } },
              { entityType: "Patient", entityId: { in: createdPatientIds } },
            ],
          },
        });
        if (createdDischargeIds.length > 0 || createdAdmissionIds.length > 0) {
          await tx.discharge.deleteMany({
            where: {
              OR: [
                ...(createdDischargeIds.length > 0
                  ? [{ id: { in: createdDischargeIds } }]
                  : []),
                ...(createdAdmissionIds.length > 0
                  ? [{ admissionId: { in: createdAdmissionIds } }]
                  : []),
              ],
            },
          });
        }
        if (createdBillIds.length > 0) {
          await tx.payment.deleteMany({ where: { billId: { in: createdBillIds } } });
          await tx.billItem.deleteMany({ where: { billId: { in: createdBillIds } } });
          await tx.bill.deleteMany({ where: { id: { in: createdBillIds } } });
        }
        if (createdAdmissionIds.length > 0) {
          await tx.admission.deleteMany({ where: { id: { in: createdAdmissionIds } } });
        }
        if (createdBedIds.length > 0) {
          await tx.bed.deleteMany({ where: { id: { in: createdBedIds } } });
        }
        if (createdWardIds.length > 0) {
          await tx.ward.deleteMany({ where: { id: { in: createdWardIds } } });
        }
        if (createdPatientIds.length > 0) {
          await tx.patient.deleteMany({ where: { id: { in: createdPatientIds } } });
        }
      },
      { maxWait: 10000, timeout: 45000 }
    );
    await prisma.$disconnect();
  }, 60_000);

  it("B1.1: keeps consecutive AuditLog exports byte-identical, decouples AuditExport metadata, stitches cursors, and stays under 4 MB", async () => {
    // Ensure >= 3 AuditLog rows exist so cursor=limit=1 spans >= 3 pages
    const countBefore = await prisma.auditLog.count();
    if (countBefore < 3) {
      for (let i = 0; i < 3 - countBefore; i++) {
        await prisma.auditLog.create({
          data: {
            organizationId: DEFAULT_ORG_ID,
            facilityId: DEFAULT_FACILITY_ID,
            actorUserId: adminActor.id,
            action: `BATCH1_AUDIT_SEED_${i}`,
            entityType: "Patient",
            entityId: `b1-seed-${Date.now()}-${i}`,
            details: { idx: i },
          },
        });
      }
    }

    const totalBefore = await prisma.auditLog.count();
    const exp1 = await exportAuditLogsSnapshot(adminActor, { limit: 2000 });
    const totalAfter1 = await prisma.auditLog.count();
    const exp2 = await exportAuditLogsSnapshot(adminActor, { limit: 2000 });
    const totalAfter2 = await prisma.auditLog.count();

    expect(totalAfter1).toBe(totalBefore);
    expect(totalAfter2).toBe(totalBefore);
    expect(exp1.manifest.integrity.recordsSha256).toBe(
      exp2.manifest.integrity.recordsSha256
    );
    expect(exp1.manifest.integrity.lastRecordHash).toBe(
      exp2.manifest.integrity.lastRecordHash
    );
    expect(exp1.jsonlContent).toBe(exp2.jsonlContent);

    const serializedBytes = Buffer.byteLength(JSON.stringify(exp1), "utf8");
    expect(serializedBytes).toBeLessThan(4 * 1024 * 1024);

    // Cursor pagination reconstructs one contiguous hash chain across independent HTTP-style calls
    const p1 = await exportAuditLogsSnapshot(adminActor, { limit: 1 });
    expect(p1.hasMore).toBe(true);
    expect(p1.nextCursor).toMatch(/^\d+$/);

    const p2 = await exportAuditLogsSnapshot(adminActor, {
      limit: 1,
      cursor: p1.nextCursor!,
    });
    expect(p2.manifest.metadata.chainStartAnchor).toBe(
      p1.manifest.integrity.lastRecordHash
    );
    expect(p2.manifest.integrity.firstSeq).toBe(
      (p1.manifest.integrity.lastSeq ?? 0) + 1
    );

    const p3 = await exportAuditLogsSnapshot(adminActor, {
      limit: 3000,
      cursor: p2.nextCursor ?? p1.nextCursor!,
    });

    // R1: standalone non-genesis page 2 must fail closed without checkpoint; verifyPageSet verifies whole sequence
    const standaloneP2 = verifyAuditExportBundle({
      jsonlContent: p2.jsonlContent,
      manifest: p2.manifest,
      allowUnsigned: true,
    });
    expect(standaloneP2.valid).toBe(false);
    expect(standaloneP2.errors.join(" ")).toContain("NON_GENESIS_PAGE_UNVERIFIED");

    expect(verifyPageSet([p1, p2, p3])).toEqual({
      ok: true,
      brokenAtPage: null,
      errors: [],
    });

    const combinedJsonl = `${p1.jsonlContent}${p2.jsonlContent}${p3.jsonlContent}`;
    const combinedMetadata = {
      ...p1.manifest.metadata,
      ordering: "seq ASC" as const,
      recordCount:
        p1.manifest.metadata.recordCount +
        p2.manifest.metadata.recordCount +
        p3.manifest.metadata.recordCount,
    };
    const combinedRecordsSha = sha256Hex(Buffer.from(combinedJsonl, "utf8"));
    const combinedCoreIntegrity = {
      firstSeq: p1.manifest.integrity.firstSeq,
      lastSeq: p3.manifest.integrity.lastSeq,
      firstRecordId: p1.manifest.integrity.firstRecordId,
      lastRecordId: p3.manifest.integrity.lastRecordId,
      firstRecordHash: p1.manifest.integrity.firstRecordHash,
      lastRecordHash: p3.manifest.integrity.lastRecordHash,
      recordsSha256: combinedRecordsSha,
    };
    const combinedCheck = verifyAuditExportBundle({
      jsonlContent: combinedJsonl,
      manifest: {
        metadata: combinedMetadata,
        integrity: {
          ...combinedCoreIntegrity,
          manifestSha256: computeManifestCoreDigest(
            combinedMetadata,
            combinedCoreIntegrity
          ),
        },
        signature: { algorithm: "unsigned", keyId: null, value: null },
      },
      allowUnsigned: true,
    });
    expect(combinedCheck.valid).toBe(true);
    expect(combinedCheck.level).toBe("hash-chain-only");
    expect(combinedCheck.errors).toEqual([]);
  });

  it("B1.2: recovers from genuine in-TX ON CONFLICT duplicate Payment/Admission collisions without SQLSTATE 25P02 aborted transactions", async () => {
    const ts = Date.now();
    const ward = await prisma.ward.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        name: `B1.2 Ward ${ts}`,
        type: "GENERAL",
        dailyRatePaise: 100_000,
      },
    });
    createdWardIds.push(ward.id);

    const [bed1, bed2, patient1, patient2] = await Promise.all([
      prisma.bed.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          wardId: ward.id,
          roomNumber: "B1-1",
          bedNumber: `B12A-${String(ts).slice(-4)}`,
          type: "GENERAL",
          status: "AVAILABLE",
          dailyRatePaise: 100_000,
        },
      }),
      prisma.bed.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          wardId: ward.id,
          roomNumber: "B1-2",
          bedNumber: `B12B-${String(ts).slice(-4)}`,
          type: "GENERAL",
          status: "AVAILABLE",
          dailyRatePaise: 100_000,
        },
      }),
      createPatient(
        {
          fullName: `B1.2 Patient Alpha ${ts}`,
          ageYears: 36,
          gender: "FEMALE",
          phone: `+91-91111-${String(ts).slice(-5)}`,
          address: "100 Batch One Way",
          emergencyContactName: "Kin",
          emergencyContactPhone: "+91-90000-11111",
        },
        receptionActor
      ),
      createPatient(
        {
          fullName: `B1.2 Patient Beta ${ts}`,
          ageYears: 41,
          gender: "MALE",
          phone: `+91-92222-${String(ts).slice(-5)}`,
          address: "200 Batch One Way",
          emergencyContactName: "Kin",
          emergencyContactPhone: "+91-90000-22222",
        },
        receptionActor
      ),
    ]);
    createdBedIds.push(bed1.id, bed2.id);
    createdPatientIds.push(patient1.id, patient2.id);

    // 1. Atomic Admission barrier race on 1 bed -> strictly 1 winner, clean conflict & rollback on loser
    const [r1, r2] = await runWithBarrier([
      () =>
        createAdmission(
          {
            patientId: patient1.id,
            attendingDoctorId: doctorId,
            bedId: bed1.id,
            department,
            reason: "B1.2 Bed Race 1",
          },
          receptionActor
        ),
      () =>
        createAdmission(
          {
            patientId: patient2.id,
            attendingDoctorId: doctorId,
            bedId: bed1.id,
            department,
            reason: "B1.2 Bed Race 2",
          },
          receptionActor
        ),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      statusCode: 409,
      code: "BED_NOT_AVAILABLE",
    });
    const winningAdm = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof createAdmission>>>).value;
    const losingPatientId =
      winningAdm.patientId === patient1.id ? patient2.id : patient1.id;
    createdAdmissionIds.push(winningAdm.id);
    createdBillIds.push(winningAdm.bill.id);

    // Verify loser transaction never triggered an active admission or orphan bill
    expect(await prisma.admission.count({ where: { bedId: bed1.id, status: "ADMITTED" } })).toBe(1);
    expect(await prisma.admission.count({ where: { patientId: losingPatientId } })).toBe(0);
    expect(await prisma.bill.count({ where: { patientId: losingPatientId } })).toBe(0);

    // 2. Genuine in-TX ON CONFLICT DO NOTHING collision on Admission preserves live non-25P02 TX state
    await withTransaction(async (tx) => {
      const collisionRows = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO "Admission" (
          "id", "organizationId", "facilityId", "patientId", "attendingDoctorId", "bedId", "department",
          "admissionAt", "reason", "status", "createdById", "createdAt", "updatedAt"
        )
        VALUES (
          ${`c${randomUUID().replace(/-/g, "").slice(0, 24)}`},
          ${DEFAULT_ORG_ID},
          ${DEFAULT_FACILITY_ID},
          ${winningAdm.patientId},
          ${doctorId},
          ${bed2.id},
          ${department},
          NOW(),
          'Active patient unique conflict probe',
          'ADMITTED'::"AdmissionStatus",
          ${receptionActor.id},
          NOW(),
          NOW()
        )
        ON CONFLICT DO NOTHING
        RETURNING "id"
      `;
      expect(collisionRows).toHaveLength(0);

      // Following SQL query MUST succeed inside the SAME TX (proves zero SQLSTATE 25P02!)
      const activeCheck = await tx.admission.findFirst({
        where: { patientId: winningAdm.patientId, status: "ADMITTED" },
        select: { id: true },
      });
      expect(activeCheck?.id).toBe(winningAdm.id);
    });

    // 3. Genuine in-TX ON CONFLICT DO NOTHING recovery for Payment (and 12-way barrier retry -> 0 errors)
    const addedBill = await addBillItem(
      winningAdm.bill.id,
      {
        category: "ROOM_BED",
        description: "Ward charge",
        quantity: 2,
        unitPricePaise: 50_000,
      },
      receptionActor
    );
    expect(addedBill.grandTotalPaise).toBeGreaterThan(0);

    const idemKey = `b12_idem_${ts}`;
    const reqHash = computePaymentRequestHash({
      billId: winningAdm.bill.id,
      amountPaise: 40_000,
      mode: "UPI",
      reference: "B12-UPI-1",
    });

    const pResults = await runWithBarrier(
      Array.from({ length: 12 }, () => () =>
        recordPaymentWithStatus(
          winningAdm.bill.id,
          {
            amountPaise: 40_000,
            mode: "UPI",
            reference: "B12-UPI-1",
            idempotencyKey: idemKey,
          },
          receptionActor
        )
      )
    );
    expect(pResults.every((r) => r.status === "fulfilled")).toBe(true);
    expect(
      pResults.filter(
        (r) =>
          r.status === "fulfilled" &&
          !r.value.replayed
      )
    ).toHaveLength(1);
    expect(
      await prisma.payment.count({
        where: { billId: winningAdm.bill.id, idempotencyKey: idemKey },
      })
    ).toBe(1);

    // Direct in-TX collision probe on ("billId", "idempotencyKey") followed by TX recovery query (zero 25P02!)
    await withTransaction(async (tx) => {
      const payConflict = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO "Payment" (
          "id", "organizationId", "facilityId", "billId", "amountPaise", "mode", "reference",
          "idempotencyKey", "requestHash", "paidAt", "recordedById", "createdAt"
        )
        VALUES (
          ${`c${randomUUID().replace(/-/g, "").slice(0, 24)}`},
          ${DEFAULT_ORG_ID},
          ${DEFAULT_FACILITY_ID},
          ${winningAdm.bill.id},
          40000::integer,
          'UPI'::"PaymentMode",
          'B12-UPI-1'::text,
          ${idemKey}::varchar(128),
          ${reqHash}::varchar(64),
          NOW(),
          ${receptionActor.id},
          NOW()
        )
        ON CONFLICT DO NOTHING
        RETURNING "id"
      `;
      expect(payConflict).toHaveLength(0);
      const foundInSameTx = await tx.payment.findUnique({
        where: {
          billId_idempotencyKey: {
            billId: winningAdm.bill.id,
            idempotencyKey: idemKey,
          },
        },
        select: { requestHash: true },
      });
      expect(foundInSameTx?.requestHash).toBe(reqHash);
    });

    // Cleanly settle & discharge to release bed1
    const preSettle = await prisma.bill.findUniqueOrThrow({ where: { id: winningAdm.bill.id } });
    await recordPaymentWithStatus(
      winningAdm.bill.id,
      { amountPaise: preSettle.balancePaise, mode: "CASH", idempotencyKey: `${idemKey}_final` },
      receptionActor
    );
    const dis = await processDischarge(
      {
        admissionId: winningAdm.id,
        diagnosis: "Recovered cleanly",
        summary: "Cleared B1.2 fixture.",
        advice: "Follow up.",
      },
      receptionActor
    );
    createdDischargeIds.push(dis.discharge.id);
  }, 90_000);

  it("B1.3: enforces NO_CHARGE, NO_BILL_ITEMS discharge gate, override path, and discounted 0-total itemized discharge", async () => {
    const ts = Date.now();
    const ward = await prisma.ward.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        name: `B1.3 Ward ${ts}`,
        type: "PRIVATE",
        dailyRatePaise: 200_000,
      },
    });
    createdWardIds.push(ward.id);

    const [bedEmpty, bedDiscountZero, patEmpty, patDiscount] =
      await Promise.all([
        prisma.bed.create({
          data: {
            organizationId: DEFAULT_ORG_ID,
            facilityId: DEFAULT_FACILITY_ID,
            wardId: ward.id,
            roomNumber: "R1",
            bedNumber: `B13E-${String(ts).slice(-4)}`,
            type: "PRIVATE",
            status: "AVAILABLE",
            dailyRatePaise: 200_000,
          },
        }),
        prisma.bed.create({
          data: {
            organizationId: DEFAULT_ORG_ID,
            facilityId: DEFAULT_FACILITY_ID,
            wardId: ward.id,
            roomNumber: "R3",
            bedNumber: `B13D-${String(ts).slice(-4)}`,
            type: "PRIVATE",
            status: "AVAILABLE",
            dailyRatePaise: 200_000,
          },
        }),
        createPatient(
          {
            fullName: `B13 Empty Pat ${ts}`,
            ageYears: 29,
            gender: "FEMALE",
            phone: `+91-93333-${String(ts).slice(-5)}`,
            address: "13 Empty Lane",
            emergencyContactName: "Kin",
            emergencyContactPhone: "+91-90000-33333",
          },
          receptionActor
        ),
        createPatient(
          {
            fullName: `B13 DiscountZero Pat ${ts}`,
            ageYears: 52,
            gender: "OTHER",
            phone: `+91-95555-${String(ts).slice(-5)}`,
            address: "15 Charity Lane",
            emergencyContactName: "Kin",
            emergencyContactPhone: "+91-90000-55555",
          },
          receptionActor
        ),
      ]);

    createdBedIds.push(bedEmpty.id, bedDiscountZero.id);
    createdPatientIds.push(patEmpty.id, patDiscount.id);

    // Scenario A: Auto-created 0-item bill is NO_CHARGE; standard discharge blocks with 409 NO_BILL_ITEMS; Admin override allowed
    const admEmpty = await createAdmission(
      {
        patientId: patEmpty.id,
        attendingDoctorId: doctorId,
        bedId: bedEmpty.id,
        department,
        reason: "Zero-item discharge gate test",
      },
      receptionActor
    );
    createdAdmissionIds.push(admEmpty.id);
    createdBillIds.push(admEmpty.bill.id);

    expect(admEmpty.bill.paymentStatus).toBe("NO_CHARGE");
    expect(admEmpty.bill.grandTotalPaise).toBe(0);

    await expect(
      processDischarge(
        {
          admissionId: admEmpty.id,
          diagnosis: "Cleared early",
          summary: "Attempt standard empty bill discharge",
          advice: "Rest",
        },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "NO_BILL_ITEMS" });

    // Even ADMIN cannot discharge zero-item bill without explicit override reason >= 10 chars
    await expect(
      processDischarge(
        {
          admissionId: admEmpty.id,
          diagnosis: "Cleared early",
          summary: "Admin without override attempt",
          advice: "Rest",
        },
        adminActor
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "NO_BILL_ITEMS" });

    const overrideZeroDis = await processDischarge(
      {
        admissionId: admEmpty.id,
        diagnosis: "Zero-charge observation stay",
        summary: "Cleared via audited Admin zero-item override",
        advice: "Routine follow-up",
        allowPendingDuesOverride: true,
        overrideReason: "Emergency transfer cancelled prior to room charge posting",
      },
      adminActor
    );
    createdDischargeIds.push(overrideZeroDis.discharge.id);
    expect(overrideZeroDis.discharge.adminOverrideUsed).toBe(true);
    expect(overrideZeroDis.bed.status).toBe("AVAILABLE");

    // Scenario B: Itemized 100%-discounted NO_CHARGE bill MUST permit standard discharge cleanly
    const admDiscount = await createAdmission(
      {
        patientId: patDiscount.id,
        attendingDoctorId: doctorId,
        bedId: bedDiscountZero.id,
        department,
        reason: "Free clinic charity care itemized zero charge",
      },
      receptionActor
    );
    createdAdmissionIds.push(admDiscount.id);
    createdBillIds.push(admDiscount.bill.id);

    await addBillItem(
      admDiscount.bill.id,
      {
        category: "CONSULTATION",
        description: "Charity care consultation",
        quantity: 1,
        unitPricePaise: 50_000,
      },
      receptionActor
    );
    const waivedBill = await updateBillAdjustments(
      admDiscount.bill.id,
      { discountPaise: 50_000, taxRateBps: 0 },
      receptionActor
    );
    expect(waivedBill.grandTotalPaise).toBe(0);
    expect(waivedBill.paymentStatus).toBe("NO_CHARGE");

    const cleanZeroDis = await processDischarge(
      {
        admissionId: admDiscount.id,
        diagnosis: "Charity OPD/IPD care",
        summary: "Itemized full waiver verified.",
        advice: "Follow up.",
      },
      receptionActor
    );
    createdDischargeIds.push(cleanZeroDis.discharge.id);
    expect(cleanZeroDis.admission.status).toBe("DISCHARGED");
  }, 120_000);

  it("B1.4: blocks downward mutations on paid bills with 409 CREDIT_BALANCE_REQUIRES_REFUND and rolls back cleanly", async () => {
    const ts = Date.now();
    const ward = await prisma.ward.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        name: `B1.4 Ward ${ts}`,
        type: "PRIVATE",
        dailyRatePaise: 200_000,
      },
    });
    createdWardIds.push(ward.id);

    const [bedPaid, patPaid] = await Promise.all([
      prisma.bed.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          wardId: ward.id,
          roomNumber: "R2",
          bedNumber: `B14P-${String(ts).slice(-4)}`,
          type: "PRIVATE",
          status: "AVAILABLE",
          dailyRatePaise: 200_000,
        },
      }),
      createPatient(
        {
          fullName: `B14 Paid Pat ${ts}`,
          ageYears: 44,
          gender: "MALE",
          phone: `+91-94444-${String(ts).slice(-5)}`,
          address: "14 Refund Lane",
          emergencyContactName: "Kin",
          emergencyContactPhone: "+91-90000-44444",
        },
        receptionActor
      ),
    ]);

    createdBedIds.push(bedPaid.id);
    createdPatientIds.push(patPaid.id);

    const admPaid = await createAdmission(
      {
        patientId: patPaid.id,
        attendingDoctorId: doctorId,
        bedId: bedPaid.id,
        department,
        reason: "Paid bill downward-mutation guard test",
      },
      receptionActor
    );
    createdAdmissionIds.push(admPaid.id);
    createdBillIds.push(admPaid.bill.id);

    await updateBillAdjustments(
      admPaid.bill.id,
      { taxRateBps: 0, discountPaise: 0 },
      receptionActor
    );
    await addBillItem(
      admPaid.bill.id,
      {
        category: "CONSULTATION",
        description: "Consult Fee",
        quantity: 1,
        unitPricePaise: 50_000,
      },
      receptionActor
    );
    const bAfterBoth = await addBillItem(
      admPaid.bill.id,
      {
        category: "PROCEDURE",
        description: "Minor Procedure",
        quantity: 1,
        unitPricePaise: 100_000,
      },
      receptionActor
    );
    const procItem = bAfterBoth.items.find((i) => i.description === "Minor Procedure")!;
    expect(bAfterBoth.grandTotalPaise).toBe(150_000);

    // Collect ₹1,000 (100_000 paise) partial payment -> UNPAID -> PARTIALLY_PAID
    await recordPaymentWithStatus(
      admPaid.bill.id,
      {
        amountPaise: 100_000,
        mode: "CASH",
        idempotencyKey: `b14_pay_${ts}`,
      },
      receptionActor
    );

    // Attempt to delete ₹1,000 item (remaining ₹500 < ₹1,000 collected) -> 409 CREDIT_BALANCE_REQUIRES_REFUND
    await expect(
      deleteBillItem(admPaid.bill.id, procItem.id, receptionActor)
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CREDIT_BALANCE_REQUIRES_REFUND",
    });

    // Item MUST still exist (transaction rolled back cleanly)
    const itemStillPresent = await prisma.billItem.findUnique({ where: { id: procItem.id } });
    expect(itemStillPresent).not.toBeNull();

    // Attempt to reduce item unit price to ₹200 (total ₹700 < ₹1,000 paid) -> 409 CREDIT_BALANCE_REQUIRES_REFUND
    await expect(
      updateBillItem(
        admPaid.bill.id,
        procItem.id,
        { unitPricePaise: 20_000 },
        receptionActor
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CREDIT_BALANCE_REQUIRES_REFUND",
    });

    // Attempt to raise discount to ₹800 (grandTotal ₹700 < ₹1,000 paid) -> 409 CREDIT_BALANCE_REQUIRES_REFUND
    await expect(
      updateBillAdjustments(
        admPaid.bill.id,
        { discountPaise: 80_000 },
        receptionActor
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CREDIT_BALANCE_REQUIRES_REFUND",
    });

    // Standard unpaid discharge blocked -> settle remaining ₹500 -> clean discharge
    await expect(
      processDischarge(
        {
          admissionId: admPaid.id,
          diagnosis: "Unsettled balance test",
          summary: "Should fail unpaid",
          advice: "Settle",
        },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "OUTSTANDING_DUES_BLOCKED" });

    await recordPaymentWithStatus(
      admPaid.bill.id,
      { amountPaise: 50_000, mode: "CASH", idempotencyKey: `b14_settle_${ts}` },
      receptionActor
    );
    const settledDis = await processDischarge(
      {
        admissionId: admPaid.id,
        diagnosis: "Settled after payment",
        summary: "Clean discharge after full settlement",
        advice: "Follow up in 5 days",
      },
      receptionActor
    );
    createdDischargeIds.push(settledDis.discharge.id);
    expect(settledDis.admission.status).toBe("DISCHARGED");
  }, 120_000);

  it("B1.5: allocates 40 concurrent distinct per-year 2026 UHIDs without locks and maintains independent 2027 sequence counters", async () => {
    const ts = Date.now();
    const batchResults = await Promise.allSettled(
      Array.from({ length: 40 }, (_, i) =>
        createPatient(
          {
            fullName: `B15 Burst Patient ${ts}-${i}`,
            ageYears: 30 + (i % 20),
            gender: i % 2 === 0 ? "MALE" : "FEMALE",
            phone: `+91-96${String(i).padStart(3, "0")}-${String(ts).slice(-5)}`,
            address: `${i + 1} Sequence Plaza`,
            emergencyContactName: "Emergency Contact",
            emergencyContactPhone: "+91-90000-66666",
          },
          receptionActor
        )
      )
    );

    const createdPatients = batchResults
      .filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createPatient>>> =>
          r.status === "fulfilled"
      )
      .map((r) => r.value);
    createdPatientIds.push(...createdPatients.map((p) => p.id));

    expect(createdPatients).toHaveLength(40);
    const uhids = createdPatients.map((p) => p.uhid);
    expect(new Set(uhids).size).toBe(40);
    for (const uhid of uhids) {
      expect(uhid).toMatch(/^HIMS-2026-\d{5}$/);
    }

    // Verify independent 2027 sequence via SECURITY DEFINER function
    const next2027A = await prisma.$queryRaw<Array<{ seq: bigint }>>`
      SELECT public.next_uhid_seq(2027::integer)::bigint AS seq
    `;
    const next2027B = await prisma.$queryRaw<Array<{ seq: bigint }>>`
      SELECT public.next_uhid_seq(2027::integer)::bigint AS seq
    `;
    expect(Number(next2027B[0].seq)).toBe(Number(next2027A[0].seq) + 1);

    // R8: Ensure provisioned sequence window retains >= 1 full calendar year of headroom
    const provisionedSeqs = await prisma.$queryRaw<Array<{ sequencename: string }>>`
      SELECT sequencename::text AS sequencename
      FROM pg_sequences
      WHERE schemaname = 'public'
        AND (sequencename LIKE 'uhid\\_%\\_seq' ESCAPE '\\' OR sequencename LIKE 'bill\\_%\\_seq' ESCAPE '\\')
    `;
    const maxYear = Math.max(
      ...provisionedSeqs.map((s) => Number(/(\d{4})/.exec(s.sequencename)?.[1] ?? 0))
    );
    expect(new Date().getUTCFullYear()).toBeLessThan(maxYear);
  }, 90_000);
});
