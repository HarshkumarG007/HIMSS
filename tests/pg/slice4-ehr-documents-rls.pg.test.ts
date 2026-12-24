import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
const ownerPrisma = createTestPrismaClient({ max: 2 });
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "postgres", "db", "hims_postgres"]);

function deriveLocalRoleUrl(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl);
  u.username = role;
  u.password = password;
  return u.toString();
}

let appPrisma!: PrismaClient;

const runTag = randomUUID().slice(0, 8);
const orgA = `org_s4a_${runTag}`;
const facA = `fac_s4a_${runTag}`;
const orgB = `org_s4b_${runTag}`;
const facB = `fac_s4b_${runTag}`;
const userA = `u_s4a_${runTag}`;
const patA = `p_s4a_${runTag}`;
const docId = `doc_s4_${runTag}`;

describe("Slice 4 — EHR Core & PatientDocument Forced RLS + Append-Only Trigger (PG 18)", () => {
  beforeAll(async () => {
    const parsed = new URL(ownerUrl);
    const appUrl =
      process.env.PG_APP_TEST_DATABASE_URL ||
      (LOCAL_HOSTS.has(parsed.hostname)
        ? deriveLocalRoleUrl(ownerUrl, "hims_app", "hims_app_ci_pass")
        : "");
    if (!appUrl) throw new Error("PG_APP_TEST_DATABASE_URL required on non-local host");
    appPrisma = createPgPrismaClient(appUrl, { max: 1 });

    const pwHash = await hashPassword("SynthPass#2026!");
    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: orgA, slug: `s4a-${runTag}`, name: "S4 Org A" } });
      await tx.facility.create({ data: { id: facA, organizationId: orgA, code: `S4A${runTag.slice(0, 3).toUpperCase()}`, name: "Fac A" } });
      await tx.organization.create({ data: { id: orgB, slug: `s4b-${runTag}`, name: "S4 Org B" } });
      await tx.facility.create({ data: { id: facB, organizationId: orgB, code: `S4B${runTag.slice(0, 3).toUpperCase()}`, name: "Fac B" } });
      await tx.user.create({
        data: { id: userA, name: "S4 Admin", email: `s4.${runTag}@example.invalid`, passwordHash: pwHash, role: "ADMIN", active: true },
      });
      await tx.facilityMembership.create({
        data: { organizationId: orgA, facilityId: facA, userId: userA, role: "ADMIN", active: true },
      });
      await tx.patient.create({
        data: {
          id: patA,
          organizationId: orgA,
          facilityId: facA,
          uhid: `S4-${runTag}`,
          fullName: "Synth S4 Patient",
          ageYears: 45,
          gender: "MALE",
          phone: "9000000201",
          address: "Synth Address",
          emergencyContactName: "EC",
          emergencyContactPhone: "9000000202",
        },
      });
      await tx.patientDocument.create({
        data: {
          id: docId,
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          category: "LAB_REPORT",
          title: "Initial Lab Report",
          version: 1,
          fileName: "lab-v1.pdf",
          mimeType: "application/pdf",
          sizeBytes: 512,
          sha256Hex: "a".repeat(64),
          storageDriver: "METADATA_ONLY",
          storageKey: `${orgA}/${facA}/${patA}/${randomUUID()}.pdf`,
          uploadedById: userA,
        },
      });
    });
  });

  afterAll(async () => {
    await ownerPrisma.$transaction(async (tx) => {
      await tx.facilityMembership.updateMany({ where: { userId: userA }, data: { active: false } });
      await tx.user.updateMany({ where: { id: userA }, data: { active: false } });
    });
    await appPrisma?.$disconnect();
    await ownerPrisma.$disconnect();
  });

  it("isolates PatientDocument across tenants and returns 0 rows when GUCs are unset", async () => {
    const unsetRows = await appPrisma.patientDocument.findMany({ where: { id: docId } });
    expect(unsetRows).toHaveLength(0);

    const orgBRows = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgB}, true),
               set_config('app.current_facility_id', ${facB}, true)
      `;
      return tx.patientDocument.findMany({ where: { id: docId } });
    });
    expect(orgBRows).toHaveLength(0);

    const orgARows = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgA}, true),
               set_config('app.current_facility_id', ${facA}, true)
      `;
      return tx.patientDocument.findMany({ where: { id: docId } });
    });
    expect(orgARows).toHaveLength(1);
  });

  it("blocks UPDATE and DELETE on immutable PatientDocument for both hims_app and owner trigger", async () => {
    await expect(
      appPrisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT set_config('app.current_org_id', ${orgA}, true),
                 set_config('app.current_facility_id', ${facA}, true)
        `;
        return tx.patientDocument.update({ where: { id: docId }, data: { title: "Tampered" } });
      })
    ).rejects.toThrow();

    await expect(
      ownerPrisma.patientDocument.update({ where: { id: docId }, data: { title: "Owner Tampered" } })
    ).rejects.toThrow(/append-only|immutable/i);

    await expect(
      ownerPrisma.patientDocument.delete({ where: { id: docId } })
    ).rejects.toThrow(/append-only|immutable/i);
  });

  it("enforces SQL CHECK constraints on PatientCondition and ActiveMedication", async () => {
    await expect(
      ownerPrisma.patientCondition.create({
        data: {
          id: `cond_bad_${runTag}`,
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          codeSystem: "ICD_11",
          code: null,
          displayName: "Missing Code",
          recordedById: userA,
        },
      })
    ).rejects.toThrow();

    await expect(
      ownerPrisma.activeMedication.create({
        data: {
          id: `med_bad_${runTag}`,
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          medicationName: "Stopped Med",
          dosage: "10mg",
          frequency: "OD",
          status: "STOPPED",
          stopReason: "no",
          recordedById: userA,
        },
      })
    ).rejects.toThrow();
  });
});
