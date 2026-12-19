import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import { saveConsultation } from "@/services/consultation-service";
import {
  mergeDuplicatePatients,
  recordPatientAllergy,
  unmergePatientRecord,
} from "@/services/clinical-safety-service";
import {
  createWaitlistEntry,
  offerWaitlistVacancy,
  recoverAndRetryNotifications,
} from "@/services/waitlist-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_p172_a_${tag}`;
const facAId = `fac_p172_a_${tag}`;
const depAId = `dep_p172_a_${tag}`;
const orgBId = `org_p172_b_${tag}`;
const facBId = `fac_p172_b_${tag}`;
const dupCode = `CL${tag.slice(0, 4).toUpperCase()}`;

let adminA!: AuthenticatedUser;
let receptionA!: AuthenticatedUser;
let docA!: AuthenticatedUser;
let docAId = "";
let patTargetId = "";
let patSourceId = "";
let patThirdId = "";
let apptTargetId = "";
let billSlotId = "";
let wlPat1Id = "";
let wlPat2Id = "";
let todayLocal = "";

async function expectErrorMatching(fn: () => Promise<unknown>, pattern: RegExp) {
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

describe("Phase 17.2 — Adversarial Audit Remediation Verification", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    if (!explicitApp) throw new Error("Set PG_APP_TEST_DATABASE_URL");
    appPrisma = createPgPrismaClient(explicitApp, { max: 3, connectionTimeoutMillis: 5_000 });
    const pwHash = await hashPassword("P172Test@123");
    todayLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `p172-a-${tag}`, name: "P17.2 Hospital A" },
          { id: orgBId, slug: `p172-b-${tag}`, name: "P17.2 Hospital B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: dupCode, name: "Colliding A", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: dupCode.toLowerCase(), name: "Colliding B", timezone: "Asia/Kolkata" },
        ],
      });
      await tx.department.create({
        data: { id: depAId, organizationId: orgAId, facilityId: facAId, code: "GEN", name: "General Medicine" },
      });

      const uAdm = await tx.user.create({ data: { name: "P172 Adm", email: `p172.adm.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });
      const uRec = await tx.user.create({ data: { name: "P172 Rec", email: `p172.rec.${tag}@hims.test`, passwordHash: pwHash, role: "RECEPTION" } });
      const uDoc = await tx.user.create({ data: { name: "P172 Doc", email: `p172.doc.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const d = await tx.doctor.create({
        data: { organizationId: orgAId, facilityId: facAId, departmentId: depAId, userId: uDoc.id, name: "Dr. Audit", department: "General Medicine", speciality: "IM", phone: "+91-9000300001", email: `p172.dr.${tag}@hims.test`, availability: "Mon-Sat" },
      });
      docAId = d.id;

      await tx.facilityMembership.createMany({
        data: [
          { userId: uAdm.id, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
          { userId: uRec.id, organizationId: orgAId, facilityId: facAId, role: "RECEPTION" },
          { userId: uDoc.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
        ],
      });

      const mkPat = (uhid: string, fullName: string) =>
        tx.patient.create({
          data: {
            organizationId: orgAId, facilityId: facAId, uhid, fullName, ageYears: 44, gender: "FEMALE",
            phone: "+91-9811300001", address: "Audit Lane", emergencyContactName: "Kin", emergencyContactPhone: "+91-9811399901",
          },
        });
      const pT = await mkPat(`P172-${tag}-T`, "Target Patient");
      const pS = await mkPat(`P172-${tag}-S`, "Source Allergy Patient");
      const p3 = await mkPat(`P172-${tag}-3`, "Third Chain Patient");
      const pW1 = await mkPat(`P172-${tag}-W1`, "Waitlist One");
      const pW2 = await mkPat(`P172-${tag}-W2`, "Waitlist Two");
      patTargetId = pT.id;
      patSourceId = pS.id;
      patThirdId = p3.id;
      wlPat1Id = pW1.id;
      wlPat2Id = pW2.id;

      const appt = await tx.appointment.create({
        data: {
          organizationId: orgAId, facilityId: facAId, patientId: pT.id, doctorId: d.id,
          department: "General Medicine", scheduledAt: new Date(Date.now() + 3600_000),
          reason: "Merged allergy check", status: "CHECKED_IN", createdById: uRec.id,
        },
      });
      apptTargetId = appt.id;

      await tx.priorityPolicy.create({
        data: { organizationId: orgAId, facilityId: facAId, departmentId: depAId, maxConsecutiveOnsite: 2 },
      });
      const slot = await tx.slotInstance.create({
        data: {
          organizationId: orgAId, facilityId: facAId, departmentId: depAId, doctorId: d.id,
          serviceDateLocal: todayLocal, timezone: "Asia/Kolkata",
          startAt: new Date("2026-12-26T04:00:00.000Z"), endAt: new Date("2026-12-26T04:30:00.000Z"),
          effectiveCapacity: 1, onsiteQuota: 0, followupQuota: 0, remoteQuota: 0,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"), status: "OPEN",
        },
      });
      billSlotId = slot.id;

      adminA = { id: uAdm.id, name: uAdm.name, email: uAdm.email, role: "ADMIN", active: true, organizationId: orgAId, facilityId: facAId };
      receptionA = { id: uRec.id, name: uRec.name, email: uRec.email, role: "RECEPTION", active: true, organizationId: orgAId, facilityId: facAId };
      docA = { id: uDoc.id, name: uDoc.name, email: uDoc.email, role: "DOCTOR", active: true, doctorId: d.id, organizationId: orgAId, facilityId: facAId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.notificationDelivery.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.waitlistEntry.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.bill.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.patientMergeLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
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
      await ownerPrisma.$disconnect();
    }
  });

  it("1. blocks non-ADMIN create_user_with_membership, unbound list_user_facilities, and ambiguous facility codes", async () => {
    // Non-ADMIN caller -> 42501
    await expectErrorMatching(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true),
                   set_config('app.current_user_id', ${receptionA.id}, true)
          `;
          await tx.$queryRaw`
            SELECT * FROM public.create_user_with_membership(
              ${`u_evil_${tag}`}, ${`fm_evil_${tag}`}, 'Evil', ${`evil.${tag}@test.local`},
              'hash', 'ADMIN'::"UserRole", true, ${depAId}
            )
          `;
        }),
      /42501|Active tenant ADMIN caller required/i
    );

    // list_user_facilities without matching app.current_user_id -> 0 rows
    const leaked = await appPrisma.$queryRaw<Array<{ facility_id: string }>>`
      SELECT facility_id FROM public.list_user_facilities(${adminA.id})
    `;
    expect(leaked).toEqual([]);

    // Ambiguous colliding upper(code) across Org A & Org B -> fail closed (0 rows)
    const resolved = await appPrisma.$queryRaw<Array<{ facility_id: string }>>`
      SELECT facility_id FROM public.resolve_active_facility_by_code(${dupCode})
    `;
    expect(resolved).toEqual([]);
  });

  it("2. screens allergies recorded on merged source patient, blocks merge chains, and gates unmerge on post-merge Bill", async () => {
    await recordPatientAllergy(
      patSourceId,
      { substance: "Penicillin", reaction: "Anaphylaxis", severity: "LIFE_THREATENING" },
      adminA
    );
    await mergeDuplicatePatients(
      { sourcePatientId: patSourceId, targetPatientId: patTargetId, reason: "Confirmed duplicate with allergy" },
      adminA
    );

    // Transitive merge chain (patTarget has incoming merge -> cannot merge patTarget into patThird!)
    await expect(
      mergeDuplicatePatients(
        { sourcePatientId: patTargetId, targetPatientId: patThirdId, reason: "Attempt chain merge" },
        adminA
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "MERGE_CHAIN_NOT_ALLOWED" });

    // Prescribing Amoxyclav (Indian variant!) on TARGET must catch Penicillin allergy from SOURCE!
    await expect(
      saveConsultation(
        {
          appointmentId: apptTargetId,
          symptoms: "Fever",
          diagnosis: "Pharyngitis",
          notes: "Examined",
          advice: "Rest",
          prescriptions: [{ medicineName: "Amoxyclav 625mg", dosage: "1 tab", frequency: "BD", duration: "5 days" }],
        },
        docA
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "ALLERGY_CONFLICT_REQUIRES_ACK" });

    // Creating a post-merge Bill on target must trigger UNMERGE_REQUIRES_CLINICAL_REVIEW!
    await ownerPrisma.bill.create({
      data: {
        organizationId: orgAId, facilityId: facAId, patientId: patTargetId,
        billNumber: `BILL-P172-${tag}`, subtotalPaise: 1000, discountPaise: 0,
        taxRateBps: 0, taxPaise: 0, grandTotalPaise: 1000, amountPaidPaise: 0, balancePaise: 1000, paymentStatus: "UNPAID",
      },
    });
    await expect(
      unmergePatientRecord({ sourcePatientId: patSourceId, reason: "Try unmerge after post-merge bill" }, adminA)
    ).rejects.toMatchObject({ statusCode: 409, code: "UNMERGE_REQUIRES_CLINICAL_REVIEW" });
  });

  it("3. prevents double waitlist offer on 1-seat slot and recovers stale PENDING NotificationDelivery rows", async () => {
    await createWaitlistEntry(
      { departmentId: depAId, doctorId: docAId, patientId: wlPat1Id, visitType: "FOLLOW_UP", preferredDateLocal: todayLocal },
      receptionA
    );
    await createWaitlistEntry(
      { departmentId: depAId, doctorId: docAId, patientId: wlPat2Id, visitType: "NEW", preferredDateLocal: todayLocal },
      receptionA
    );

    const firstOffer = await offerWaitlistVacancy(billSlotId, 30, receptionA);
    expect(firstOffer?.entry.patientId).toBe(wlPat1Id);

    // Second offer on same 1-seat slot MUST fail 409 SLOT_FULL (active hold accounted for!)
    await expect(offerWaitlistVacancy(billSlotId, 30, receptionA)).rejects.toMatchObject({
      statusCode: 409,
      code: "SLOT_FULL",
    });

    // Simulate a worker crash leaving a stale PENDING row (>5 min old)
    const staleId = `nd_stale_${tag}`;
    await ownerPrisma.notificationDelivery.create({
      data: {
        id: staleId, organizationId: orgAId, facilityId: facAId, waitlistEntryId: firstOffer!.entry.id,
        channel: "IN_APP", template: "WAITLIST_OFFER", recipientMasked: "waitlist",
        provider: "CRASHED_WORKER", status: "PENDING", attempts: 1, maxAttempts: 5,
        idempotencyKey: `stale-key-${tag}`, updatedAt: new Date(Date.now() - 10 * 60_000),
      },
    });

    const recovered = await recoverAndRetryNotifications({ organizationId: orgAId, facilityId: facAId }, 20);
    expect(recovered.processed).toBeGreaterThanOrEqual(1);
    const afterRow = await ownerPrisma.notificationDelivery.findUnique({ where: { id: staleId } });
    expect(afterRow?.status).toBe("DEMO_NOOP");
    expect(afterRow?.attempts).toBe(2);
  });
});
