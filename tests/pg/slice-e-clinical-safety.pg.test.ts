import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import { saveConsultation } from "@/services/consultation-service";
import {
  createConsultationAmendment,
  getPatient360View,
  listPatientAllergies,
  mergeDuplicatePatients,
  recordPatientAllergy,
  recordPatientVitals,
  updatePatientAllergyStatus,
} from "@/services/clinical-safety-service";
import {
  acceptWaitlistOffer,
  cancelWaitlistEntry,
  createWaitlistEntry,
  expireStaleWaitlistOffers,
  offerWaitlistVacancy,
} from "@/services/waitlist-service";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 6 });
let appPrisma!: PrismaClient;
let auditReaderPrisma: PrismaClient | null = null;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_se_a_${tag}`;
const facAId = `fac_se_a_${tag}`;
const depAId = `dep_se_a_${tag}`;
const orgBId = `org_se_b_${tag}`;
const facBId = `fac_se_b_${tag}`;
const depBId = `dep_se_b_${tag}`;

let adminA!: AuthenticatedUser;
let receptionA!: AuthenticatedUser;
let docA1!: AuthenticatedUser;
let docA2!: AuthenticatedUser;
let adminB!: AuthenticatedUser;

let docA1Id = "";
let docA2Id = "";
let patientPrimaryId = "";
let patientDuplicateId = "";
let patientWlNewId = "";
let patientWlFollowId = "";
let patientBId = "";
let apptForAllergyId = "";
let apptForAmendId = "";
let apptForOtherDocId = "";
let apptForMergedId = "";
let wlOfferSlotId = "";
let wlRaceSlotId = "";
let todayLocal = "";

async function expectPgErrorCode(fn: () => Promise<unknown>, code: string) {
  let caught: unknown;
  try {
    await fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeTruthy();
  const text = String(caught) + " " + JSON.stringify(caught, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  expect(text).toContain(code);
}

describe("Phase 17 Slice E — Patient 360, Clinical Safety, Amendments, Merge & Waitlist", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    if (!explicitApp) throw new Error("Set PG_APP_TEST_DATABASE_URL to hims_app direct URL");
    appPrisma = createPgPrismaClient(explicitApp, { max: 4, connectionTimeoutMillis: 5_000 });

    if (process.env.PG_AUDIT_READER_TEST_DATABASE_URL) {
      auditReaderPrisma = createPgPrismaClient(process.env.PG_AUDIT_READER_TEST_DATABASE_URL, {
        max: 2,
        connectionTimeoutMillis: 5_000,
      });
    }

    const pwHash = await hashPassword("SliceETest@123");
    todayLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `se-a-${tag}`, name: "Slice E Hospital A" },
          { id: orgBId, slug: `se-b-${tag}`, name: "Slice E Hospital B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: `SEA${tag.slice(0, 5).toUpperCase()}`, name: "Hospital A", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: `SEB${tag.slice(0, 5).toUpperCase()}`, name: "Hospital B", timezone: "Asia/Kolkata" },
        ],
      });
      await tx.department.createMany({
        data: [
          { id: depAId, organizationId: orgAId, facilityId: facAId, code: "GEN", name: "General Medicine" },
          { id: depBId, organizationId: orgBId, facilityId: facBId, code: "GEN", name: "General Medicine" },
        ],
      });

      const uAdmA = await tx.user.create({ data: { name: "SE Admin A", email: `se.adm.a.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });
      const uRecA = await tx.user.create({ data: { name: "SE Rec A", email: `se.rec.a.${tag}@hims.test`, passwordHash: pwHash, role: "RECEPTION" } });
      const uDoc1 = await tx.user.create({ data: { name: "SE Doc 1", email: `se.doc1.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uDoc2 = await tx.user.create({ data: { name: "SE Doc 2", email: `se.doc2.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uAdmB = await tx.user.create({ data: { name: "SE Admin B", email: `se.adm.b.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });

      const d1 = await tx.doctor.create({
        data: {
          organizationId: orgAId, facilityId: facAId, departmentId: depAId, userId: uDoc1.id,
          name: "Dr. Kavita Rao", department: "General Medicine", speciality: "Internal Medicine",
          phone: "+91-9000100001", email: `se.dr1.${tag}@hims.test`, availability: "Mon-Sat",
        },
      });
      const d2 = await tx.doctor.create({
        data: {
          organizationId: orgAId, facilityId: facAId, departmentId: depAId, userId: uDoc2.id,
          name: "Dr. Arjun Mehta", department: "General Medicine", speciality: "Family Medicine",
          phone: "+91-9000100002", email: `se.dr2.${tag}@hims.test`, availability: "Mon-Sat",
        },
      });
      docA1Id = d1.id;
      docA2Id = d2.id;

      await tx.facilityMembership.createMany({
        data: [
          { userId: uAdmA.id, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
          { userId: uRecA.id, organizationId: orgAId, facilityId: facAId, role: "RECEPTION" },
          { userId: uDoc1.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uDoc2.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uAdmB.id, organizationId: orgBId, facilityId: facBId, role: "ADMIN" },
        ],
      });

      const p1 = await tx.patient.create({
        data: {
          organizationId: orgAId, facilityId: facAId, uhid: `SE-${tag}-P1`,
          fullName: "Meera Nair", ageYears: 42, gender: "FEMALE", phone: "+91-9811100001", address: "12 MG Road, Pune",
          emergencyContactName: "Ramesh Nair", emergencyContactPhone: "+91-9811199901",
        },
      });
      const p2 = await tx.patient.create({
        data: {
          organizationId: orgAId, facilityId: facAId, uhid: `SE-${tag}-P2`,
          fullName: "Meera Nair Dup", ageYears: 42, gender: "FEMALE", phone: "+91-9811100002", address: "12 MG Road, Pune",
          emergencyContactName: "Ramesh Nair", emergencyContactPhone: "+91-9811199901",
        },
      });
      const pWlNew = await tx.patient.create({
        data: {
          organizationId: orgAId, facilityId: facAId, uhid: `SE-${tag}-WN`,
          fullName: "Rohit Verma", ageYears: 29, gender: "MALE", phone: "+91-9811100003", address: "Sector 5",
          emergencyContactName: "Seema Verma", emergencyContactPhone: "+91-9811199903",
        },
      });
      const pWlFollow = await tx.patient.create({
        data: {
          organizationId: orgAId, facilityId: facAId, uhid: `SE-${tag}-WF`,
          fullName: "Sunita Joshi", ageYears: 54, gender: "FEMALE", phone: "+91-9811100004", address: "Park Street",
          emergencyContactName: "Anil Joshi", emergencyContactPhone: "+91-9811199904",
        },
      });
      const pB = await tx.patient.create({
        data: {
          organizationId: orgBId, facilityId: facBId, uhid: `SE-${tag}-PB`,
          fullName: "Cross Tenant Patient", ageYears: 31, gender: "OTHER", phone: "+91-9811100099", address: "Org B",
          emergencyContactName: "Org B Contact", emergencyContactPhone: "+91-9811199999",
        },
      });
      patientPrimaryId = p1.id;
      patientDuplicateId = p2.id;
      patientWlNewId = pWlNew.id;
      patientWlFollowId = pWlFollow.id;
      patientBId = pB.id;

      const baseTime = Date.now() + 60 * 60_000;
      const a1 = await tx.appointment.create({
        data: { organizationId: orgAId, facilityId: facAId, patientId: p1.id, doctorId: d1.id, department: "General Medicine", scheduledAt: new Date(baseTime), reason: "Fever", status: "CHECKED_IN", createdById: uRecA.id },
      });
      const a2 = await tx.appointment.create({
        data: { organizationId: orgAId, facilityId: facAId, patientId: p1.id, doctorId: d1.id, department: "General Medicine", scheduledAt: new Date(baseTime + 30 * 60_000), reason: "Follow-up", status: "CHECKED_IN", createdById: uRecA.id },
      });
      const a3 = await tx.appointment.create({
        data: { organizationId: orgAId, facilityId: facAId, patientId: p1.id, doctorId: d2.id, department: "General Medicine", scheduledAt: new Date(baseTime + 60 * 60_000), reason: "Second opinion", status: "CHECKED_IN", createdById: uRecA.id },
      });
      const a4 = await tx.appointment.create({
        data: { organizationId: orgAId, facilityId: facAId, patientId: p2.id, doctorId: d1.id, department: "General Medicine", scheduledAt: new Date(baseTime + 90 * 60_000), reason: "Duplicate record visit", status: "CHECKED_IN", createdById: uRecA.id },
      });
      apptForAllergyId = a1.id;
      apptForAmendId = a2.id;
      apptForOtherDocId = a3.id;
      apptForMergedId = a4.id;

      await tx.priorityPolicy.create({
        data: { organizationId: orgAId, facilityId: facAId, departmentId: depAId, maxConsecutiveOnsite: 2 },
      });

      const s1 = await tx.slotInstance.create({
        data: {
          organizationId: orgAId, facilityId: facAId, departmentId: depAId, doctorId: d1.id,
          serviceDateLocal: todayLocal, timezone: "Asia/Kolkata",
          startAt: new Date("2026-12-24T04:00:00.000Z"), endAt: new Date("2026-12-24T04:30:00.000Z"),
          effectiveCapacity: 2, onsiteQuota: 0, followupQuota: 0, remoteQuota: 0,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"), status: "OPEN",
        },
      });
      const s2 = await tx.slotInstance.create({
        data: {
          organizationId: orgAId, facilityId: facAId, departmentId: depAId, doctorId: d1.id,
          serviceDateLocal: todayLocal, timezone: "Asia/Kolkata",
          startAt: new Date("2026-12-24T05:00:00.000Z"), endAt: new Date("2026-12-24T05:30:00.000Z"),
          effectiveCapacity: 1, onsiteQuota: 0, followupQuota: 0, remoteQuota: 0,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"), status: "OPEN",
        },
      });
      wlOfferSlotId = s1.id;
      wlRaceSlotId = s2.id;

      adminA = { id: uAdmA.id, name: uAdmA.name, email: uAdmA.email, role: "ADMIN", active: true, organizationId: orgAId, facilityId: facAId };
      receptionA = { id: uRecA.id, name: uRecA.name, email: uRecA.email, role: "RECEPTION", active: true, organizationId: orgAId, facilityId: facAId };
      docA1 = { id: uDoc1.id, name: uDoc1.name, email: uDoc1.email, role: "DOCTOR", active: true, doctorId: d1.id, organizationId: orgAId, facilityId: facAId };
      docA2 = { id: uDoc2.id, name: uDoc2.name, email: uDoc2.email, role: "DOCTOR", active: true, doctorId: d2.id, organizationId: orgAId, facilityId: facAId };
      adminB = { id: uAdmB.id, name: uAdmB.name, email: uAdmB.email, role: "ADMIN", active: true, organizationId: orgBId, facilityId: facBId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.notificationDelivery.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.waitlistEntry.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.patientMergeLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.consultationAmendment.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.prescriptionItem.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.consultation.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.patientVital.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.patientAllergy.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueEvent.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueToken.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.appointment.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.slotInstance.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.priorityPolicy.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.patient.updateMany({ where: { organizationId: { in: [orgAId, orgBId] } }, data: { mergedIntoPatientId: null } });
        await tx.patient.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.doctor.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.user.deleteMany({ where: { email: { contains: tag } } });
        await tx.department.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.facility.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
      });
    } finally {
      await appPrisma.$disconnect();
      if (auditReaderPrisma) await auditReaderPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. enforces allergy conflict 409 ALLERGY_CONFLICT_REQUIRES_ACK and retains non-erasable warning snapshot on ack", async () => {
    const alg = await recordPatientAllergy(
      patientPrimaryId,
      { substance: "Penicillin", reaction: "Anaphylaxis", severity: "LIFE_THREATENING" },
      docA1
    );
    expect(alg.status).toBe("ACTIVE");

    // RECEPTION denied allergy read
    await expect(listPatientAllergies(patientPrimaryId, receptionA)).rejects.toMatchObject({ statusCode: 403 });

    // Unacknowledged cross-class prescription must fail 409 and issue a 64-hex conflictDigest
    let conflictErr: unknown;
    try {
      await saveConsultation(
        {
          appointmentId: apptForAllergyId,
          symptoms: "Sore throat and fever",
          diagnosis: "Acute pharyngitis",
          icd10Code: "J02.9",
          notes: "Examined tonsils",
          advice: "Hydration",
          prescriptions: [{ medicineName: "Amoxicillin 500mg", dosage: "1 tab", frequency: "TDS", duration: "5 days" }],
        },
        docA1
      );
    } catch (e) {
      conflictErr = e;
    }
    expect(conflictErr).toMatchObject({ statusCode: 409, code: "ALLERGY_CONFLICT_REQUIRES_ACK" });
    const conflictDigest = String(
      ((conflictErr as { details?: Record<string, unknown> }).details ?? {}).conflictDigest ?? ""
    );
    expect(conflictDigest).toMatch(/^[a-f0-9]{64}$/);

    // Explicit ack with matching conflictDigest succeeds AND persists immutable warning snapshot + signedAt + icd10Code
    const signed = await saveConsultation(
      {
        appointmentId: apptForAllergyId,
        symptoms: "Sore throat and fever",
        diagnosis: "Acute pharyngitis",
        icd10Code: "J02.9",
        notes: "Examined tonsils",
        advice: "Monitor for rash; stop if swelling",
        prescriptions: [{ medicineName: "Amoxicillin 500mg", dosage: "1 tab", frequency: "TDS", duration: "5 days" }],
        allergyConflictAck: {
          acknowledged: true,
          reason: "Patient previously tolerated oral amoxicillin after negative skin challenge",
          conflictDigest,
        },
      },
      docA1
    );
    expect(signed.signedAt).toBeTruthy();
    expect(signed.icd10Code).toBe("J02.9");
    expect(signed.allergyConflictAcked).toBe(true);
    expect(JSON.stringify(signed.allergyConflictDetails)).toContain("ALLERGY_CRITICAL_MATCH");

    // Status update allowed with reason
    const resolved = await updatePatientAllergyStatus(
      patientPrimaryId,
      alg.id,
      { status: "RESOLVED", resolvedReason: "Negative allergy challenge documented by specialist" },
      docA1
    );
    expect(resolved.status).toBe("RESOLVED");
  });

  it("2. enforces UCUM vitals CHECK bounds (23514), CRITICAL flagging, and hims_app append-only (42501)", async () => {
    const crit = await recordPatientVitals(
      patientPrimaryId,
      { systolicMmHg: 86, diastolicMmHg: 52, spo2Pct: 87, heartRateBpm: 138, tempCelsiusTenths: 396 },
      receptionA
    );
    expect(crit.criticalFlag).toBe("CRITICAL");
    expect((crit.unitMap as Record<string, string>).spo2Pct).toBe("%");

    // Direct invalid BP CHECK constraint (23514) under hims_app
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`
            INSERT INTO "PatientVital" ("id","organizationId","facilityId","patientId","systolicMmHg","diastolicMmHg","unitMap","alerts","recordedById")
            VALUES (${`v_bad_${tag}`}, ${orgAId}, ${facAId}, ${patientPrimaryId}, 80, 90, '{}'::jsonb, '[]'::jsonb, ${receptionA.id})
          `;
        }),
      "23514"
    );

    // hims_app cannot UPDATE or DELETE append-only PatientVital (42501)
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`UPDATE "PatientVital" SET "spo2Pct" = 99 WHERE "id" = ${crit.id}`;
        }),
      "42501"
    );
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`DELETE FROM "PatientVital" WHERE "id" = ${crit.id}`;
        }),
      "42501"
    );
  });

  it("3. enforces append-only ConsultationAmendment, cross-doctor 403, and preserves original note", async () => {
    const consult1 = await saveConsultation(
      {
        appointmentId: apptForAmendId,
        symptoms: "Mild cough",
        diagnosis: "Viral URI",
        notes: "Original immutable note",
        advice: "Rest",
        prescriptions: [],
      },
      docA1
    );
    await saveConsultation(
      {
        appointmentId: apptForOtherDocId,
        symptoms: "Back ache",
        diagnosis: "Lumbar strain",
        notes: "Dr Arjun confidential note",
        advice: "Physio",
        prescriptions: [],
      },
      docA2
    );

    // Cross-doctor amend denied
    await expect(
      createConsultationAmendment(
        consult1.id,
        { amendmentText: "Unauthorized edit", reason: "Attempted cross-doctor edit" },
        docA2
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    const amend = await createConsultationAmendment(
      consult1.id,
      {
        amendmentText: "Added sputum culture advice after reviewing CBC.",
        reason: "Clarifying follow-up plan",
        addendumDiagnosis: "Viral URI with persistent cough",
      },
      docA1
    );

    const originalAfter = await ownerPrisma.consultation.findUnique({ where: { id: consult1.id } });
    expect(originalAfter?.notes).toBe("Original immutable note");

    // hims_app append-only 42501 on ConsultationAmendment
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`UPDATE "ConsultationAmendment" SET "amendmentText" = 'tampered' WHERE "id" = ${amend.id}`;
        }),
      "42501"
    );
  });

  it("4. enforces non-destructive Patient merge, PATIENT_MERGED guards, append-only MergeLog, and role-redacted Patient 360", async () => {
    // RECEPTION cannot merge
    await expect(
      mergeDuplicatePatients(
        { sourcePatientId: patientDuplicateId, targetPatientId: patientPrimaryId, reason: "Unauthorized merge" },
        receptionA
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    const merged = await mergeDuplicatePatients(
      { sourcePatientId: patientDuplicateId, targetPatientId: patientPrimaryId, reason: "Confirmed duplicate record via phone & address" },
      adminA
    );
    expect(merged.source.mergedIntoPatientId).toBe(patientPrimaryId);

    // Both rows preserved
    const srcRow = await ownerPrisma.patient.findUnique({ where: { id: patientDuplicateId } });
    const tgtRow = await ownerPrisma.patient.findUnique({ where: { id: patientPrimaryId } });
    expect(srcRow?.id).toBe(patientDuplicateId);
    expect(tgtRow?.id).toBe(patientPrimaryId);

    // Merged source rejects new allergy, vitals, consultation, waitlist
    await expect(
      recordPatientAllergy(patientDuplicateId, { substance: "Sulfa", reaction: "Rash", severity: "MILD" }, docA1)
    ).rejects.toMatchObject({ statusCode: 409, code: "PATIENT_MERGED" });
    await expect(
      recordPatientVitals(patientDuplicateId, { spo2Pct: 97 }, receptionA)
    ).rejects.toMatchObject({ statusCode: 409, code: "PATIENT_MERGED" });
    await expect(
      saveConsultation(
        { appointmentId: apptForMergedId, symptoms: "Test", diagnosis: "Test", notes: "Test", advice: "Test", prescriptions: [] },
        docA1
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "PATIENT_MERGED" });

    // hims_app cannot mutate PatientMergeLog
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`DELETE FROM "PatientMergeLog" WHERE "id" = ${merged.mergeLogId}`;
        }),
      "42501"
    );

    // Patient 360° role-based projection check
    const rec360 = await getPatient360View(patientPrimaryId, receptionA);
    expect(rec360.clinicalRedacted).toBe(true);
    expect(rec360.allergies).toEqual([]);
    expect(rec360.consultations).toEqual([]);
    expect(rec360.recentMedications).toEqual([]);
    expect((rec360.patient as Record<string, unknown>).phone).toBe("+91-9811100001");

    const doc1View = await getPatient360View(patientPrimaryId, docA1);
    expect(doc1View.clinicalRedacted).toBe(false);
    expect((doc1View.patient as Record<string, unknown>).phone).toBeUndefined();
    expect((doc1View.patient as Record<string, unknown>).address).toBeUndefined();
    // Dr. Kavita sees her own 2 consultations, NOT Dr. Arjun's
    expect(doc1View.consultations.every((c) => c.doctor.id === docA1Id)).toBe(true);
    expect(doc1View.consultations.length).toBe(2);
    expect(doc1View.consultations.some((c) => c.amendments.length === 1)).toBe(true);
    expect(docA2Id).not.toBe(docA1Id);
  });

  it("5. offers waitlist FOLLOW_UP ahead of NEW, prevents concurrent accept oversell, and sweeps expired offers", async () => {
    const newEntry = await createWaitlistEntry(
      { departmentId: depAId, doctorId: docA1Id, patientId: patientWlNewId, visitType: "NEW", preferredDateLocal: todayLocal },
      receptionA
    );
    const followEntry = await createWaitlistEntry(
      { departmentId: depAId, doctorId: docA1Id, patientId: patientWlFollowId, visitType: "FOLLOW_UP", preferredDateLocal: todayLocal },
      receptionA
    );

    const offered = await offerWaitlistVacancy(wlOfferSlotId, 30, receptionA);
    expect(offered?.entry.id).toBe(followEntry.id);
    expect(offered?.offerCodeOnce.length).toBeGreaterThanOrEqual(24);

    // Cancel check on unused entry later — first test concurrent accept race on capacity=1 slot!
    const futureExpiry = new Date(Date.now() + 20 * 60_000);
    await ownerPrisma.waitlistEntry.updateMany({
      where: { id: { in: [newEntry.id, followEntry.id] } },
      data: { status: "OFFERED", offeredSlotId: wlRaceSlotId, offerExpiresAt: futureExpiry },
    });

    const raceResults = await runWithBarrier([
      () => acceptWaitlistOffer(newEntry.id, undefined, receptionA),
      () => acceptWaitlistOffer(followEntry.id, undefined, receptionA),
    ]);
    const wins = raceResults.filter((r) => r.status === "fulfilled");
    const fails = raceResults.filter((r) => r.status === "rejected");
    expect(wins).toHaveLength(1);
    expect(fails).toHaveLength(1);
    expect(String((fails[0] as PromiseRejectedResult).reason)).toMatch(/SLOT_FULL|full/i);

    const raceSlotAfter = await ownerPrisma.slotInstance.findUnique({ where: { id: wlRaceSlotId } });
    expect(
      (raceSlotAfter?.onsiteBooked ?? 0) +
        (raceSlotAfter?.followupBooked ?? 0) +
        (raceSlotAfter?.remoteBooked ?? 0) +
        (raceSlotAfter?.sharedBooked ?? 0)
    ).toBe(1);

    // Backdate remaining OFFERED entry and verify expiry sweep
    const loserId = [newEntry.id, followEntry.id].find(
      (id) => id !== (wins[0] as PromiseFulfilledResult<{ entry: { id: string } }>).value.entry.id
    )!;
    await ownerPrisma.waitlistEntry.update({
      where: { id: loserId },
      data: { offerExpiresAt: new Date(Date.now() - 60_000) },
    });
    const swept = await expireStaleWaitlistOffers(adminA);
    expect(swept.expiredCount).toBeGreaterThanOrEqual(1);
    const loserRow = await ownerPrisma.waitlistEntry.findUnique({ where: { id: loserId } });
    expect(loserRow?.status).toBe("EXPIRED");

    // Cancel an expired entry is allowed (not ACCEPTED/CANCELLED)
    const cancelled = await cancelWaitlistEntry(loserId, receptionA);
    expect(cancelled.status).toBe("CANCELLED");
  });

  it("6. isolates tenants via RLS and denies hims_audit_reader writes (42501)", async () => {
    await expect(getPatient360View(patientPrimaryId, adminB)).rejects.toMatchObject({ statusCode: 404 });
    await expect(listPatientAllergies(patientPrimaryId, adminB)).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      recordPatientAllergy(patientPrimaryId, { substance: "Latex", reaction: "Itch", severity: "MILD" }, adminB)
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(patientBId).toBeTruthy();

    // Real hims_app RLS sees zero rows from Org A when session context is Org B
    const orgBVisible = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgBId}, true),
               set_config('app.current_facility_id', ${facBId}, true)
      `;
      const algCount = await tx.patientAllergy.count();
      const vitCount = await tx.patientVital.count();
      const amendCount = await tx.consultationAmendment.count();
      const mergeCount = await tx.patientMergeLog.count();
      const wlCount = await tx.waitlistEntry.count();
      return { algCount, vitCount, amendCount, mergeCount, wlCount };
    });
    expect(orgBVisible).toEqual({ algCount: 0, vitCount: 0, amendCount: 0, mergeCount: 0, wlCount: 0 });

    // hims_audit_reader denied INSERT on Slice E tables (42501)
    const runAuditReaderInsert = async (sql: string) => {
      if (auditReaderPrisma) {
        return auditReaderPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRawUnsafe(sql);
        });
      }
      return ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE "hims_audit_reader"');
        await tx.$queryRaw`
          SELECT set_config('app.current_org_id', ${orgAId}, true),
                 set_config('app.current_facility_id', ${facAId}, true)
        `;
        await tx.$executeRawUnsafe(sql);
      });
    };

    await expectPgErrorCode(
      () =>
        runAuditReaderInsert(
          `INSERT INTO "PatientAllergy" ("id","organizationId","facilityId","patientId","substance","reaction","severity","recordedById","updatedAt") VALUES ('ar_bad','${orgAId}','${facAId}','${patientPrimaryId}','X','Y','MILD','${adminA.id}',now())`
        ),
      "42501"
    );
    await expectPgErrorCode(
      () =>
        runAuditReaderInsert(
          `INSERT INTO "PatientVital" ("id","organizationId","facilityId","patientId","spo2Pct","unitMap","alerts","recordedById") VALUES ('vr_bad','${orgAId}','${facAId}','${patientPrimaryId}',98,'{}'::jsonb,'[]'::jsonb,'${adminA.id}')`
        ),
      "42501"
    );
    await expectPgErrorCode(
      () =>
        runAuditReaderInsert(
          `INSERT INTO "WaitlistEntry" ("id","organizationId","facilityId","departmentId","patientId","preferredDateLocal","updatedAt") VALUES ('wr_bad','${orgAId}','${facAId}','${depAId}','${patientPrimaryId}','${todayLocal}',now())`
        ),
      "42501"
    );
  });
});
