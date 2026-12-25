import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
const ownerPrisma = createTestPrismaClient({ max: 2 });

function roleUrl(role: string, password: string): string {
  const u = new URL(ownerUrl);
  u.username = role;
  u.password = password;
  return u.toString();
}

let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgA = `org_s17_a_${tag}`;
const facA = `fac_s17_a_${tag}`;
const orgB = `org_s17_b_${tag}`;
const facB = `fac_s17_b_${tag}`;
const userA = `usr_s17_a_${tag}`;
const patA = `pat_s17_a_${tag}`;

async function withTenant<T>(
  client: PrismaClient,
  organizationId: string,
  facilityId: string,
  fn: (tx: Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">) => Promise<T>
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_org_id', ${organizationId}, true), set_config('app.current_facility_id', ${facilityId}, true)`;
    return fn(tx);
  });
}

describe("Slice 17 (#50) — Real PostgreSQL 18 Append-Only Incidents, Share Grants, Donors & THOTA Triggers", () => {
  beforeAll(async () => {
    const appPw = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
    const audPw = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
    appPrisma = createPgPrismaClient(process.env.PG_APP_TEST_DATABASE_URL || roleUrl("hims_app", appPw), { max: 2 });
    auditReaderPrisma = createPgPrismaClient(
      process.env.PG_AUDIT_READER_TEST_DATABASE_URL || roleUrl("hims_audit_reader", audPw),
      { max: 1 }
    );

    await ownerPrisma.organization.createMany({
      data: [
        { id: orgA, name: `S17 Org A ${tag}`, slug: `org-s17-a-${tag}` },
        { id: orgB, name: `S17 Org B ${tag}`, slug: `org-s17-b-${tag}` },
      ],
    });
    await ownerPrisma.facility.createMany({
      data: [
        { id: facA, organizationId: orgA, code: `S17A_${tag}`, name: "Fac A" },
        { id: facB, organizationId: orgB, code: `S17B_${tag}`, name: "Fac B" },
      ],
    });
    await ownerPrisma.user.create({
      data: {
        id: userA,
        name: "Dr S17",
        email: `drs17-${tag}@example.invalid`,
        passwordHash: "$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        role: "DOCTOR",
      },
    });
    await ownerPrisma.patient.create({
      data: {
        id: patA,
        organizationId: orgA,
        facilityId: facA,
        uhid: `UHID-S17-${tag}`,
        fullName: "Synth S17 Patient",
        ageYears: 34,
        gender: "OTHER",
        phone: "9000000040",
        address: "Synthetic Address",
        emergencyContactName: "Synth EC",
        emergencyContactPhone: "9000000041",
      },
    });
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
    await auditReaderPrisma.$disconnect();
    await ownerPrisma.$disconnect();
  });

  it("enforces append-only ClinicalIncident, non-reactivatable revoked shares, tenant RLS & zero audit_reader grants", async () => {
    const inc = await withTenant(appPrisma, orgA, facA, (tx) =>
      tx.clinicalIncident.create({
        data: {
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          incidentNumber: `INC-${tag}`,
          category: "MEDICATION_NEAR_MISS",
          severity: "NEAR_MISS",
          summary: "Caught duplicate dose before administration",
          immediateAction: "Flagged prescribing doctor",
          reportedById: userA,
        },
      })
    );
    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "ClinicalIncident" SET "summary" = 'tampered' WHERE "id" = $1`, inc.id)
    ).rejects.toThrow();
    await expect(
      ownerPrisma.$executeRawUnsafe(`DELETE FROM "ClinicalIncident" WHERE "id" = $1`, inc.id)
    ).rejects.toThrow();

    const grant = await withTenant(appPrisma, orgA, facA, (tx) =>
      tx.sharedHealthRecordGrant.create({
        data: {
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          grantRef: `SHG-${tag}`,
          recipientLabel: "Caregiver",
          recipientKind: "CAREGIVER",
          allowedScopesJson: ["VITALS"],
          mentalHealthExcluded: true,
          accessCodeHash: "d".repeat(64),
          expiresAt: new Date(Date.now() + 86_400_000),
          status: "REVOKED",
          revokedReason: "Patient withdrew consent",
          revokedAt: new Date(),
          grantedById: userA,
        },
      })
    );
    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "SharedHealthRecordGrant" SET "status" = 'ACTIVE' WHERE "id" = $1`, grant.id)
    ).rejects.toThrow(/ABORT:/);

    expect(await withTenant(appPrisma, orgB, facB, (tx) => tx.clinicalIncident.findMany())).toHaveLength(0);
    await expect(auditReaderPrisma.clinicalIncident.findMany()).rejects.toThrow(/permission denied/i);
    await expect(auditReaderPrisma.voluntaryBloodDonor.findMany()).rejects.toThrow(/permission denied/i);
    await expect(auditReaderPrisma.organReferralLog.findMany()).rejects.toThrow(/permission denied/i);
  });
});
