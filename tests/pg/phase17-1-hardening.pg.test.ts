import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import { saveConsultation } from "@/services/consultation-service";
import {
  getPatient360View,
  listPatientAllergies,
  listPatientVitals,
  mergeDuplicatePatients,
  recordPatientAllergy,
  recordPatientVitals,
  unmergePatientRecord,
  updatePatientAllergyStatus,
} from "@/services/clinical-safety-service";
import {
  createWaitlistEntry,
  dispatchIdempotentWaitlistNotification,
  getWaitlistAutomationHealth,
  offerWaitlistVacancy,
  runWaitlistExpirySweep,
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
const orgAId = `org_p171_a_${tag}`;
const facAId = `fac_p171_a_${tag}`;
const depAId = `dep_p171_a_${tag}`;
const orgBId = `org_p171_b_${tag}`;
const facBId = `fac_p171_b_${tag}`;
const depBId = `dep_p171_b_${tag}`;

let adminA!: AuthenticatedUser;
let receptionA!: AuthenticatedUser;
let docAssigned!: AuthenticatedUser;
let docUnassigned!: AuthenticatedUser;
let docUnlinked!: AuthenticatedUser;
let adminB!: AuthenticatedUser;
let docB!: AuthenticatedUser;

let docAssignedId = "";
let patientCaredId = "";
let patientDupCleanId = "";
let patientDupActiveId = "";
let patientWlId = "";
let apptReplayId = "";
let wlSlotId = "";
let todayLocal = "";

async function expectPgErrorCode(fn: () => Promise<unknown>, code: string) {
  let caught: unknown;
  try {
    await fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeTruthy();
  const text =
    String(caught) +
    " " +
    JSON.stringify(caught, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  expect(text).toContain(code);
}

describe("Phase 17.1 — Care-Relationship Auth, Replay-Proof Allergy Ack, Unmerge & Waitlist Automation", () => {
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

    const pwHash = await hashPassword("P171Test@123");
    todayLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `p171-a-${tag}`, name: "P17.1 Hospital A" },
          { id: orgBId, slug: `p171-b-${tag}`, name: "P17.1 Hospital B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: `P71A${tag.slice(0, 4).toUpperCase()}`, name: "Fac A", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: `P71B${tag.slice(0, 4).toUpperCase()}`, name: "Fac B", timezone: "Asia/Kolkata" },
        ],
      });
      await tx.department.createMany({
        data: [
          { id: depAId, organizationId: orgAId, facilityId: facAId, code: "GEN", name: "General Medicine" },
          { id: depBId, organizationId: orgBId, facilityId: facBId, code: "GEN", name: "General Medicine" },
        ],
      });

      const uAdmA = await tx.user.create({ data: { name: "P171 Adm A", email: `p171.adm.a.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });
      const uRecA = await tx.user.create({ data: { name: "P171 Rec A", email: `p171.rec.a.${tag}@hims.test`, passwordHash: pwHash, role: "RECEPTION" } });
      const uDoc1 = await tx.user.create({ data: { name: "P171 Doc Assigned", email: `p171.d1.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uDoc2 = await tx.user.create({ data: { name: "P171 Doc Unassigned", email: `p171.d2.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uDoc3 = await tx.user.create({ data: { name: "P171 Doc Unlinked", email: `p171.d3.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uAdmB = await tx.user.create({ data: { name: "P171 Adm B", email: `p171.adm.b.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });
      const uDocB = await tx.user.create({ data: { name: "P171 Doc B", email: `p171.db.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });

      const d1 = await tx.doctor.create({
        data: { organizationId: orgAId, facilityId: facAId, departmentId: depAId, userId: uDoc1.id, name: "Dr. Caring", department: "General Medicine", speciality: "IM", phone: "+91-9000200001", email: `p171.dr1.${tag}@hims.test`, availability: "Mon-Sat" },
      });
      const d2 = await tx.doctor.create({
        data: { organizationId: orgAId, facilityId: facAId, departmentId: depAId, userId: uDoc2.id, name: "Dr. Outsider", department: "General Medicine", speciality: "IM", phone: "+91-9000200002", email: `p171.dr2.${tag}@hims.test`, availability: "Mon-Sat" },
      });
      const dB = await tx.doctor.create({
        data: { organizationId: orgBId, facilityId: facBId, departmentId: depBId, userId: uDocB.id, name: "Dr. OrgB", department: "General Medicine", speciality: "IM", phone: "+91-9000200009", email: `p171.drb.${tag}@hims.test`, availability: "Mon-Sat" },
      });
      docAssignedId = d1.id;

      await tx.facilityMembership.createMany({
        data: [
          { userId: uAdmA.id, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
          { userId: uRecA.id, organizationId: orgAId, facilityId: facAId, role: "RECEPTION" },
          { userId: uDoc1.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uDoc2.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uDoc3.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uAdmB.id, organizationId: orgBId, facilityId: facBId, role: "ADMIN" },
          { userId: uDocB.id, organizationId: orgBId, facilityId: facBId, role: "DOCTOR" },
        ],
      });

      const mkPat = (uhid: string, fullName: string) =>
        tx.patient.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            uhid,
            fullName,
            ageYears: 40,
            gender: "FEMALE",
            phone: "+91-9811200001",
            address: "Ward Street",
            emergencyContactName: "Kin",
            emergencyContactPhone: "+91-9811299901",
          },
        });
      const p1 = await mkPat(`P171-${tag}-P1`, "Ananya Iyer");
      const p2 = await mkPat(`P171-${tag}-P2`, "Ananya Clean Dup");
      const p3 = await mkPat(`P171-${tag}-P3`, "Ananya Active Dup");
      const p4 = await mkPat(`P171-${tag}-P4`, "Waitlist Patient");
      patientCaredId = p1.id;
      patientDupCleanId = p2.id;
      patientDupActiveId = p3.id;
      patientWlId = p4.id;

      const appt1 = await tx.appointment.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          patientId: p1.id,
          doctorId: d1.id,
          department: "General Medicine",
          scheduledAt: new Date(Date.now() + 3600_000),
          reason: "Allergy check",
          status: "CHECKED_IN",
          createdById: uRecA.id,
        },
      });
      apptReplayId = appt1.id;

      await tx.priorityPolicy.create({
        data: { organizationId: orgAId, facilityId: facAId, departmentId: depAId, maxConsecutiveOnsite: 2 },
      });
      const slot = await tx.slotInstance.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          doctorId: d1.id,
          serviceDateLocal: todayLocal,
          timezone: "Asia/Kolkata",
          startAt: new Date("2026-12-25T04:00:00.000Z"),
          endAt: new Date("2026-12-25T04:30:00.000Z"),
          effectiveCapacity: 3,
          onsiteQuota: 0,
          followupQuota: 0,
          remoteQuota: 0,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"),
          status: "OPEN",
        },
      });
      wlSlotId = slot.id;

      adminA = { id: uAdmA.id, name: uAdmA.name, email: uAdmA.email, role: "ADMIN", active: true, organizationId: orgAId, facilityId: facAId };
      receptionA = { id: uRecA.id, name: uRecA.name, email: uRecA.email, role: "RECEPTION", active: true, organizationId: orgAId, facilityId: facAId };
      docAssigned = { id: uDoc1.id, name: uDoc1.name, email: uDoc1.email, role: "DOCTOR", active: true, doctorId: d1.id, organizationId: orgAId, facilityId: facAId };
      docUnassigned = { id: uDoc2.id, name: uDoc2.name, email: uDoc2.email, role: "DOCTOR", active: true, doctorId: d2.id, organizationId: orgAId, facilityId: facAId };
      docUnlinked = { id: uDoc3.id, name: uDoc3.name, email: uDoc3.email, role: "DOCTOR", active: true, doctorId: null, organizationId: orgAId, facilityId: facAId };
      adminB = { id: uAdmB.id, name: uAdmB.name, email: uAdmB.email, role: "ADMIN", active: true, organizationId: orgBId, facilityId: facBId };
      docB = { id: uDocB.id, name: uDocB.name, email: uDocB.email, role: "DOCTOR", active: true, doctorId: dB.id, organizationId: orgBId, facilityId: facBId };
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
        await tx.appointment.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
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

  it("P0.1: enforces DOCTOR care-relationship authorization on all direct patient clinical endpoints", async () => {
    const alg = await recordPatientAllergy(
      patientCaredId,
      { substance: "Penicillin", reaction: "Anaphylaxis", severity: "LIFE_THREATENING" },
      docAssigned
    );

    // Unassigned doctor in SAME facility -> strictly 403 on every direct read & write!
    await expect(getPatient360View(patientCaredId, docUnassigned)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listPatientAllergies(patientCaredId, docUnassigned)).rejects.toMatchObject({ statusCode: 403 });
    await expect(recordPatientAllergy(patientCaredId, { substance: "Latex", reaction: "Rash", severity: "MILD" }, docUnassigned)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updatePatientAllergyStatus(patientCaredId, alg.id, { status: "RESOLVED", resolvedReason: "Unauthorized update" }, docUnassigned)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listPatientVitals(patientCaredId, docUnassigned)).rejects.toMatchObject({ statusCode: 403 });
    await expect(recordPatientVitals(patientCaredId, { spo2Pct: 98 }, docUnassigned)).rejects.toMatchObject({ statusCode: 403 });

    // Unlinked doctor (doctorId = null) -> strictly 403!
    await expect(getPatient360View(patientCaredId, docUnlinked)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listPatientAllergies(patientCaredId, docUnlinked)).rejects.toMatchObject({ statusCode: 403 });

    // Cross-tenant doctor -> strictly 404 (no enumeration!)
    await expect(getPatient360View(patientCaredId, docB)).rejects.toMatchObject({ statusCode: 404 });

    // Assigned doctor -> allowed (200) with zero phone/address
    const view = await getPatient360View(patientCaredId, docAssigned);
    expect(view.allergies).toHaveLength(1);
    expect((view.patient as Record<string, unknown>).phone).toBeUndefined();
    expect(docAssignedId).toBeTruthy();
  });

  it("P0.2: prevents replaying an old allergy acknowledgement digest against a modified prescription", async () => {
    const rxOriginal = [{ medicineName: "Amoxicillin 500mg", dosage: "1 tab", frequency: "TDS", duration: "5 days" }];
    let firstErr: unknown;
    try {
      await saveConsultation(
        { appointmentId: apptReplayId, symptoms: "Fever", diagnosis: "URI", notes: "Check", advice: "Rest", prescriptions: rxOriginal },
        docAssigned
      );
    } catch (e) {
      firstErr = e;
    }
    expect(firstErr).toMatchObject({ statusCode: 409, code: "ALLERGY_CONFLICT_REQUIRES_ACK" });
    const digest = String(((firstErr as { details?: Record<string, unknown> }).details ?? {}).conflictDigest ?? "");
    expect(digest).toMatch(/^[a-f0-9]{64}$/);

    // Replay with modified dosage -> 409 ALLERGY_ACK_STALE_OR_MISMATCH
    await expect(
      saveConsultation(
        {
          appointmentId: apptReplayId,
          symptoms: "Fever",
          diagnosis: "URI",
          notes: "Check",
          advice: "Rest",
          prescriptions: [{ medicineName: "Amoxicillin 500mg", dosage: "2 tabs", frequency: "TDS", duration: "5 days" }],
          allergyConflictAck: { acknowledged: true, reason: "Replaying old digest for higher dose", conflictDigest: digest },
        },
        docAssigned
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "ALLERGY_ACK_STALE_OR_MISMATCH" });

    // Replay with extra medicine -> 409 ALLERGY_ACK_STALE_OR_MISMATCH
    await expect(
      saveConsultation(
        {
          appointmentId: apptReplayId,
          symptoms: "Fever",
          diagnosis: "URI",
          notes: "Check",
          advice: "Rest",
          prescriptions: [
            ...rxOriginal,
            { medicineName: "Paracetamol 500mg", dosage: "1 tab", frequency: "SOS", duration: "3 days" },
          ],
          allergyConflictAck: { acknowledged: true, reason: "Replaying old digest with extra drug", conflictDigest: digest },
        },
        docAssigned
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "ALLERGY_ACK_STALE_OR_MISMATCH" });

    // Exact matching prescription + digest succeeds and persists digest in immutable snapshot!
    const signed = await saveConsultation(
      {
        appointmentId: apptReplayId,
        symptoms: "Fever",
        diagnosis: "URI",
        notes: "Check",
        advice: "Monitor closely",
        prescriptions: rxOriginal,
        allergyConflictAck: {
          acknowledged: true,
          reason: "Patient tolerated oral dose under supervision",
          conflictDigest: digest,
        },
      },
      docAssigned
    );
    expect(JSON.stringify(signed.allergyConflictDetails)).toContain(digest);
  });

  it("P0.3: enforces ADMIN-only non-destructive unmerge, post-merge clinical review gate, and MergeLog CHECK (23514)", async () => {
    // Clean merge + unmerge (zero post-merge activity)
    await mergeDuplicatePatients(
      { sourcePatientId: patientDupCleanId, targetPatientId: patientCaredId, reason: "Identity audit test merge" },
      adminA
    );
    await expect(
      unmergePatientRecord({ sourcePatientId: patientDupCleanId, reason: "Unauthorized attempt" }, receptionA)
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      unmergePatientRecord({ sourcePatientId: patientDupCleanId, reason: "Unauthorized attempt" }, docAssigned)
    ).rejects.toMatchObject({ statusCode: 403 });

    const cleanUnmerge = await unmergePatientRecord(
      { sourcePatientId: patientDupCleanId, reason: "Confirmed distinct individuals" },
      adminA
    );
    expect(cleanUnmerge.source.mergedIntoPatientId).toBeNull();
    expect(cleanUnmerge.postMergeActivityCount).toBe(0);

    // Second merge FOLLOWED by clinical activity (vital on target) -> requires review!
    await mergeDuplicatePatients(
      { sourcePatientId: patientDupActiveId, targetPatientId: patientCaredId, reason: "Duplicate review test merge" },
      adminA
    );
    await recordPatientVitals(patientCaredId, { spo2Pct: 97 }, receptionA);

    await expect(
      unmergePatientRecord({ sourcePatientId: patientDupActiveId, reason: "Trying without review" }, adminA)
    ).rejects.toMatchObject({ statusCode: 409, code: "UNMERGE_REQUIRES_CLINICAL_REVIEW" });

    // SQL CHECK MergeLog_review_notes and MergeLog_activity_nonneg reject invalid rows under hims_app
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`
            INSERT INTO "PatientMergeLog" ("id","organizationId","facilityId","eventType","sourcePatientId","targetPatientId","reason","postMergeActivityChecked","postMergeActivityCount","reviewConfirmed","mergedById")
            VALUES (${`ml_bad_${tag}`}, ${orgAId}, ${facAId}, 'UNMERGE', ${patientDupActiveId}, ${patientCaredId}, 'bypass attempt', true, 1, false, ${adminA.id})
          `;
        }),
      "23514"
    );
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`
            INSERT INTO "PatientMergeLog" ("id","organizationId","facilityId","eventType","sourcePatientId","targetPatientId","reason","postMergeActivityChecked","postMergeActivityCount","reviewConfirmed","mergedById")
            VALUES (${`ml_neg_${tag}`}, ${orgAId}, ${facAId}, 'UNMERGE', ${patientDupActiveId}, ${patientCaredId}, 'negative count', true, -1, false, ${adminA.id})
          `;
        }),
      "23514"
    );

    // With explicit review confirmation + notes -> succeeds, preserves BOTH MERGE & UNMERGE rows!
    const reviewed = await unmergePatientRecord(
      {
        sourcePatientId: patientDupActiveId,
        reason: "Reviewed post-merge vital and separating records",
        reviewConfirmed: true,
        reviewNotes: "Confirmed SpO2 97% belongs solely to primary Ananya Iyer UHID.",
      },
      adminA
    );
    expect(reviewed.source.mergedIntoPatientId).toBeNull();
    expect(reviewed.postMergeActivityCount).toBeGreaterThanOrEqual(1);

    const logs = await ownerPrisma.patientMergeLog.findMany({
      where: { sourcePatientId: patientDupActiveId },
      orderBy: { createdAt: "asc" },
    });
    expect(logs.map((l) => l.eventType)).toEqual(["MERGE", "UNMERGE"]);
  });

  it("P0.4: tracks NotificationDelivery decoupled from offers, expires idempotently with SKIP LOCKED, and isolates RPC/RLS", async () => {
    const entry = await createWaitlistEntry(
      { departmentId: depAId, doctorId: docAssignedId, patientId: patientWlId, visitType: "FOLLOW_UP", preferredDateLocal: todayLocal },
      receptionA
    );
    const offered = await offerWaitlistVacancy(wlSlotId, 30, receptionA);
    expect(offered?.entry.id).toBe(entry.id);

    const deliv = await ownerPrisma.notificationDelivery.findFirst({ where: { waitlistEntryId: entry.id } });
    expect(deliv?.status).toBe("DEMO_NOOP");

    // Backdate expiry and simulate FAILED delivery (proving expiry never depends on SMS success!)
    await ownerPrisma.waitlistEntry.update({
      where: { id: entry.id },
      data: { offerExpiresAt: new Date(Date.now() - 120_000) },
    });
    if (deliv) {
      await ownerPrisma.notificationDelivery.update({
        where: { id: deliv.id },
        data: { status: "FAILED", lastError: "Simulated SMS outage" },
      });
    }

    const healthBefore = await getWaitlistAutomationHealth(adminA);
    expect(healthBefore.overdueUnprocessedOffers).toBe(1);
    expect(healthBefore.notificationCounts.FAILED).toBe(1);

    // Concurrent expiry sweeps -> exactly 1 expires it!
    const tenant = { organizationId: orgAId, facilityId: facAId };
    const race = await runWithBarrier([
      () => runWaitlistExpirySweep(tenant, null),
      () => runWaitlistExpirySweep(tenant, null),
    ]);
    const expiredSum = race
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof runWaitlistExpirySweep>>> => r.status === "fulfilled")
      .reduce((acc, r) => acc + r.value.expiredCount, 0);
    expect(expiredSum).toBe(1);

    const healthAfter = await getWaitlistAutomationHealth(adminA);
    expect(healthAfter.overdueUnprocessedOffers).toBe(0);

    // SECURITY DEFINER list_active_facility_contexts() callable by hims_app (never leaks PII)
    const ctxRows = await appPrisma.$queryRaw<Array<{ organization_id: string; facility_id: string }>>`
      SELECT organization_id, facility_id FROM public.list_active_facility_contexts()
    `;
    expect(ctxRows.some((r) => r.organization_id === orgAId && r.facility_id === facAId)).toBe(true);

    // RLS hides Org A NotificationDelivery from Org B under hims_app
    const orgBCount = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgBId}, true),
               set_config('app.current_facility_id', ${facBId}, true)
      `;
      return tx.notificationDelivery.count();
    });
    expect(orgBCount).toBe(0);
    expect(adminB.organizationId).toBe(orgBId);

    // hims_app cannot DELETE from NotificationDelivery (42501)
    if (deliv) {
      await expectPgErrorCode(
        () =>
          appPrisma.$transaction(async (tx) => {
            await tx.$queryRaw`
              SELECT set_config('app.current_org_id', ${orgAId}, true),
                     set_config('app.current_facility_id', ${facAId}, true)
            `;
            await tx.$executeRaw`DELETE FROM "NotificationDelivery" WHERE "id" = ${deliv.id}`;
          }),
        "42501"
      );
    }

    // Claim-first notification delivery idempotency under concurrent workers:
    // exactly 1 worker claims and transitions; the duplicate skips external dispatch!
    const sharedKey = `wl-race-notif-${tag}`;
    const notifRace = await runWithBarrier([
      () =>
        dispatchIdempotentWaitlistNotification(tenant, {
          waitlistEntryId: entry.id,
          facilityCode: `P71A${tag.slice(0, 4).toUpperCase()}`,
          idempotencyKey: sharedKey,
        }),
      () =>
        dispatchIdempotentWaitlistNotification(tenant, {
          waitlistEntryId: entry.id,
          facilityCode: `P71A${tag.slice(0, 4).toUpperCase()}`,
          idempotencyKey: sharedKey,
        }),
    ]);
    const notifResults = notifRace
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof dispatchIdempotentWaitlistNotification>>> => r.status === "fulfilled")
      .map((r) => r.value);
    expect(notifResults.filter((r) => r.claimed)).toHaveLength(1);
    expect(notifResults.filter((r) => r.status === "SKIPPED_DUPLICATE")).toHaveLength(1);
    const notifRowCount = await ownerPrisma.notificationDelivery.count({
      where: { facilityId: facAId, idempotencyKey: sharedKey },
    });
    expect(notifRowCount).toBe(1);

    // SQL CHECK NotifDeliv_state_timestamps & Waitlist_dead_letter_attempts (23514)
    await expectPgErrorCode(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true)
          `;
          await tx.$executeRaw`
            INSERT INTO "NotificationDelivery" ("id","organizationId","facilityId","channel","template","recipientMasked","provider","status","attempts","maxAttempts","updatedAt")
            VALUES (${`nd_bad_${tag}`}, ${orgAId}, ${facAId}, 'IN_APP', 'WAITLIST_OFFER', 'x', 'DEMO', 'SENT', 1, 5, now())
          `;
        }),
      "23514"
    );
    await expectPgErrorCode(
      () =>
        ownerPrisma.waitlistEntry.update({
          where: { id: entry.id },
          data: { expireAttempts: 0, deadLetteredAt: new Date() },
        }),
      "23514"
    );

    // hims_audit_reader denied both list_active_facility_contexts() and NotificationDelivery (42501)
    const runReader = async (sql: string) => {
      if (auditReaderPrisma) {
        return auditReaderPrisma.$executeRawUnsafe(sql);
      }
      return ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE "hims_audit_reader"');
        await tx.$executeRawUnsafe(sql);
      });
    };
    await expectPgErrorCode(() => runReader(`SELECT * FROM public.list_active_facility_contexts()`), "42501");
    await expectPgErrorCode(() => runReader(`SELECT count(*) FROM "NotificationDelivery"`), "42501");
  });
});
