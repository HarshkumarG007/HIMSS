import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { generateShareAccessToken } from "@/lib/slice17-coordination";
import {
  redeemSharedHealthRecordToken,
  SHARE_GRANT_UNAVAILABLE_MESSAGE,
} from "@/services/shared-record-redeem-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
const ownerPrisma = createTestPrismaClient({ max: 2 });

function resolveRoleUrl(envVar: string, role: string, fallbackPassword: string): string {
  const explicit = process.env[envVar];
  if (explicit) return explicit;
  const u = new URL(ownerUrl);
  u.username = role;
  u.password = fallbackPassword;
  return u.toString();
}

let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgId = `org_shg_${tag}`;
const facId = `fac_shg_${tag}`;
const userId = `usr_shg_${tag}`;
const docId = `doc_shg_${tag}`;
const docPsychId = `doc_psy_${tag}`;
const patId = `pat_shg_${tag}`;
const apptMedId = `apt_med_${tag}`;
const apptPsyId = `apt_psy_${tag}`;
const wardId = `wrd_shg_${tag}`;
const bedId = `bed_shg_${tag}`;
const admId = `adm_shg_${tag}`;

describe("Slice 17 (#51) — Real PostgreSQL 18 SharedHealthRecordGrant Redemption Security", () => {
  beforeAll(async () => {
    const appPw = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
    const audPw = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
    appPrisma = createPgPrismaClient(resolveRoleUrl("PG_APP_TEST_DATABASE_URL", "hims_app", appPw), { max: 4 });
    auditReaderPrisma = createPgPrismaClient(
      resolveRoleUrl("PG_AUDIT_READER_TEST_DATABASE_URL", "hims_audit_reader", audPw),
      { max: 2 }
    );

    await ownerPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_org_id', ${orgId}, true), set_config('app.current_facility_id', ${facId}, true)`;
      await tx.organization.create({ data: { id: orgId, name: "Share Test Org", slug: `share-${tag}` } });
      await tx.facility.create({ data: { id: facId, organizationId: orgId, code: `SH${tag.slice(0, 4).toUpperCase()}`, name: "Share Test Clinic" } });
      await tx.user.create({
        data: {
          id: userId,
          name: "Share Clinician",
          email: `shg-${tag}@example.invalid`,
          passwordHash: "$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          role: "DOCTOR",
        },
      });
      await tx.doctor.createMany({
        data: [
          {
            id: docId,
            organizationId: orgId,
            facilityId: facId,
            name: "Dr Gen",
            department: "General Medicine",
            speciality: "Internal Medicine",
            phone: "9000000011",
            email: `gen-${tag}@example.invalid`,
            availability: "Mon-Fri",
            consultationFeePaise: 50000,
          },
          {
            id: docPsychId,
            organizationId: orgId,
            facilityId: facId,
            name: "Dr Mind",
            department: "Psychiatry",
            speciality: "Psychiatry",
            phone: "9000000012",
            email: `psy-${tag}@example.invalid`,
            availability: "Mon-Fri",
            consultationFeePaise: 80000,
          },
        ],
      });
      await tx.patient.create({
        data: {
          id: patId,
          organizationId: orgId,
          facilityId: facId,
          uhid: `SHG-PAT-${tag}`,
          fullName: "Synthetic Share Patient",
          canonicalName: "synthetic share patient",
          ageYears: 39,
          gender: "FEMALE",
          phone: "9876501234",
          canonicalPhone: "9876501234",
          address: "Secret Residential Address 123",
          emergencyContactName: "Hidden Contact",
          emergencyContactPhone: "9876509999",
        },
      });
      await tx.patientAllergy.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          patientId: patId,
          substance: "Penicillin",
          reaction: "Rash",
          severity: "SEVERE",
          status: "ACTIVE",
          recordedById: userId,
        },
      });
      await tx.appointment.createMany({
        data: [
          {
            id: apptMedId,
            organizationId: orgId,
            facilityId: facId,
            patientId: patId,
            doctorId: docId,
            department: "General Medicine",
            scheduledAt: new Date(Date.now() + 86_400_000),
            reason: "Fever check",
            status: "COMPLETED",
            createdById: userId,
          },
          {
            id: apptPsyId,
            organizationId: orgId,
            facilityId: facId,
            patientId: patId,
            doctorId: docPsychId,
            department: "Psychiatry",
            scheduledAt: new Date(Date.now() + 172_800_000),
            reason: "Confidential MH session",
            status: "COMPLETED",
            createdById: userId,
          },
        ],
      });
      await tx.consultation.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          appointmentId: apptMedId,
          patientId: patId,
          doctorId: docId,
          symptoms: "Fever",
          diagnosis: "Viral pyrexia",
          notes: "Hydration",
          advice: "Rest",
          prescriptions: {
            create: {
              organizationId: orgId,
              facilityId: facId,
              medicineName: "Paracetamol 500mg",
              dosage: "1 tab",
              frequency: "SOS",
              duration: "3 days",
            },
          },
        },
      });
      await tx.consultation.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          appointmentId: apptPsyId,
          patientId: patId,
          doctorId: docPsychId,
          symptoms: "Anxiety",
          diagnosis: "Psychiatric evaluation",
          notes: "Confidential psychiatric note",
          advice: "Therapy",
          prescriptions: {
            create: {
              organizationId: orgId,
              facilityId: facId,
              medicineName: "SHOULD_NOT_LEAK_MED",
              dosage: "10mg",
              frequency: "OD",
              duration: "14 days",
            },
          },
        },
      });
      await tx.ward.create({
        data: {
          id: wardId,
          organizationId: orgId,
          facilityId: facId,
          name: `W-${tag}`,
          type: "GENERAL",
          dailyRatePaise: 100000,
        },
      });
      await tx.bed.create({
        data: {
          id: bedId,
          organizationId: orgId,
          facilityId: facId,
          wardId,
          roomNumber: "101",
          bedNumber: "B1",
          type: "GENERAL",
          status: "AVAILABLE",
          dailyRatePaise: 100000,
        },
      });
      await tx.admission.create({
        data: {
          id: admId,
          organizationId: orgId,
          facilityId: facId,
          patientId: patId,
          attendingDoctorId: docId,
          bedId,
          department: "General Medicine",
          reason: "Observation",
          status: "DISCHARGED",
          createdById: userId,
        },
      });
      await tx.discharge.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          admissionId: admId,
          dischargedById: userId,
          diagnosis: "Confidential psychiatric note follow-up",
          summary: "Internal summary",
          advice: "Routine hydration",
          adminOverrideUsed: true,
          overrideReason: "Must never leak override reason",
        },
      });
    });
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
    await auditReaderPrisma.$disconnect();
    await ownerPrisma.$disconnect();
  });

  it("redeems strictly allow-listed fields, blocks indirect MHCA data, audits without PHI/token, and enforces immediate revocation", async () => {
    const activeTok = generateShareAccessToken();
    const expiredTok = generateShareAccessToken();
    const grantId = `shg_act_${tag}`;

    await ownerPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_org_id', ${orgId}, true), set_config('app.current_facility_id', ${facId}, true)`;
      await tx.sharedHealthRecordGrant.createMany({
        data: [
          {
            id: grantId,
            organizationId: orgId,
            facilityId: facId,
            patientId: patId,
            grantRef: `SHG-A-${tag}`,
            recipientLabel: "Hidden Caregiver Name",
            recipientKind: "CAREGIVER",
            allowedScopesJson: [
              "DEMOGRAPHICS",
              "ALLERGIES",
              "APPOINTMENTS",
              "PRESCRIPTIONS",
              "DISCHARGE_SUMMARIES",
              "MENTAL_HEALTH",
            ],
            mentalHealthExcluded: true,
            accessCodeHash: activeTok.accessCodeHash,
            expiresAt: new Date(Date.now() + 3_600_000),
            grantedById: userId,
          },
          {
            id: `shg_exp_${tag}`,
            organizationId: orgId,
            facilityId: facId,
            patientId: patId,
            grantRef: `SHG-E-${tag}`,
            recipientLabel: "Expired",
            recipientKind: "EXTERNAL_DOCTOR",
            allowedScopesJson: ["DEMOGRAPHICS"],
            mentalHealthExcluded: true,
            accessCodeHash: expiredTok.accessCodeHash,
            createdAt: new Date(Date.now() - 7_200_000),
            expiresAt: new Date(Date.now() - 3_600_000),
            grantedById: userId,
          },
        ],
      });
    });

    // 1. Valid redemption (note: service uses default prisma singleton configured to DB)
    const redeemed = await redeemSharedHealthRecordToken(activeTok.rawToken);
    expect(redeemed.mentalHealthExcluded).toBe(true);
    expect(redeemed.allowedScopes).not.toContain("MENTAL_HEALTH");
    expect(redeemed.records.demographics).toEqual({
      uhid: `SHG-PAT-${tag}`,
      fullName: "Synthetic Share Patient",
      ageYears: 39,
      gender: "FEMALE",
    });
    const serialized = JSON.stringify(redeemed);
    expect(serialized).not.toContain("9876501234");
    expect(serialized).not.toContain("Secret Residential Address");
    expect(serialized).not.toContain("9876509999");
    expect(serialized).not.toContain("Hidden Caregiver Name");
    expect(serialized).not.toContain("SHOULD_NOT_LEAK_MED");
    expect(serialized).not.toContain("Must never leak override reason");
    expect(serialized).not.toContain(activeTok.rawToken);
    expect(redeemed.records.appointments?.some((a) => a.department === "Psychiatry")).toBe(false);
    expect(redeemed.records.prescriptions?.map((p) => p.medicineName)).toEqual(["Paracetamol 500mg"]);
    expect(redeemed.records.dischargeSummaries?.[0]?.diagnosis).toBe("[EXCLUDED_MHCA_2017]");
    expect(redeemed.records.labReports).toBeUndefined();

    // 2. Audit log contains zero plaintext token & zero patient PHI
    const auditRows = await ownerPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_org_id', ${orgId}, true), set_config('app.current_facility_id', ${facId}, true)`;
      return tx.auditLog.findMany({
        where: { organizationId: orgId, facilityId: facId, action: "RECORD_SHARE_GRANT_REDEEMED" },
      });
    });
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0].actorUserId).toBeNull();
    expect(JSON.stringify(auditRows[0].details)).not.toContain(activeTok.rawToken);
    expect(JSON.stringify(auditRows[0].details)).not.toContain("Synthetic Share Patient");

    // 3. Expired & unknown return identical generic 404 (no enumeration)
    const unknownTok = generateShareAccessToken().rawToken;
    for (const tok of [expiredTok.rawToken, unknownTok]) {
      await expect(redeemSharedHealthRecordToken(tok)).rejects.toMatchObject({
        statusCode: 404,
        code: "SHARE_GRANT_UNAVAILABLE",
        message: SHARE_GRANT_UNAVAILABLE_MESSAGE,
      });
    }

    // 4. hims_app can execute RPC; hims_audit_reader is denied 42501
    const appRpc = await appPrisma.$queryRaw<Array<{ grant_id: string }>>`
      SELECT grant_id FROM public.resolve_shared_record_grant_by_hash(${activeTok.accessCodeHash})
    `;
    expect(appRpc).toHaveLength(1);
    await expect(
      auditReaderPrisma.$queryRaw`
        SELECT * FROM public.resolve_shared_record_grant_by_hash(${activeTok.accessCodeHash})
      `
    ).rejects.toThrow(/permission denied|42501/i);

    // 5. Immediate revocation takes effect & concurrent redeem cannot succeed after commit
    await ownerPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_org_id', ${orgId}, true), set_config('app.current_facility_id', ${facId}, true)`;
      await tx.sharedHealthRecordGrant.update({
        where: { id: grantId },
        data: { status: "REVOKED", revokedAt: new Date(), revokedReason: "Patient withdrew consent" },
      });
    });
    await expect(redeemSharedHealthRecordToken(activeTok.rawToken)).rejects.toMatchObject({
      statusCode: 404,
      code: "SHARE_GRANT_UNAVAILABLE",
      message: SHARE_GRANT_UNAVAILABLE_MESSAGE,
    });
    const appAfterRevoke = await appPrisma.$queryRaw<Array<{ grant_id: string }>>`
      SELECT grant_id FROM public.resolve_shared_record_grant_by_hash(${activeTok.accessCodeHash})
    `;
    expect(appAfterRevoke).toHaveLength(0);
  });
});
