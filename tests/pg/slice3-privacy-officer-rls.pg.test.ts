import { createHash, randomUUID } from "node:crypto";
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
const orgId = `org_s3po_${runTag}`;
const facId = `fac_s3po_${runTag}`;
const poUserId = `u_s3po_${runTag}`;
const docUserId = `u_s3doc_${runTag}`;
const docId = `d_s3doc_${runTag}`;
const patId = `p_s3pat_${runTag}`;
const noteBody = `PRIVACY_OFFICER_MUST_NEVER_READ_${runTag}`;
const noteSha = createHash("sha256").update(noteBody, "utf8").digest("hex");

describe("Slice 3 — PRIVACY_OFFICER Zero Standing Clinical / MentalHealthNote RLS (PG 18)", () => {
  beforeAll(async () => {
    const parsed = new URL(ownerUrl);
    const appUrl =
      process.env.PG_APP_TEST_DATABASE_URL ||
      (LOCAL_HOSTS.has(parsed.hostname)
        ? deriveLocalRoleUrl(ownerUrl, "hims_app", "hims_app_ci_pass")
        : "");
    if (!appUrl) {
      throw new Error("PG_APP_TEST_DATABASE_URL required on non-local host");
    }
    appPrisma = createPgPrismaClient(appUrl, { max: 1 });

    const pwHash = await hashPassword("SynthPass#2026!");
    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({
        data: { id: orgId, slug: `s3po-${runTag}`, name: `S3 PO Org ${runTag}` },
      });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: `S3${runTag.slice(0, 4).toUpperCase()}`, name: "S3 Main" },
      });
      await tx.user.create({
        data: {
          id: poUserId,
          name: "Privacy Officer",
          email: `po.${runTag}@example.invalid`,
          passwordHash: pwHash,
          role: "PRIVACY_OFFICER",
          active: true,
        },
      });
      await tx.facilityMembership.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          userId: poUserId,
          role: "PRIVACY_OFFICER",
          active: true,
        },
      });
      await tx.user.create({
        data: {
          id: docUserId,
          name: "Treating Clinician",
          email: `doc.${runTag}@example.invalid`,
          passwordHash: pwHash,
          role: "DOCTOR",
          active: true,
        },
      });
      await tx.facilityMembership.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          userId: docUserId,
          role: "DOCTOR",
          active: true,
        },
      });
      await tx.doctor.create({
        data: {
          id: docId,
          organizationId: orgId,
          facilityId: facId,
          userId: docUserId,
          name: "Dr S3 Treating",
          department: "Mental Health",
          speciality: "Psychiatry",
          phone: "9000000100",
          email: `doc.${runTag}@example.invalid`,
          availability: "Mon-Fri",
          practitionerType: "MENTAL_HEALTH",
          active: true,
        },
      });
      await tx.patient.create({
        data: {
          id: patId,
          organizationId: orgId,
          facilityId: facId,
          uhid: `S3PO-${runTag}`,
          fullName: "Synth MH Patient",
          ageYears: 30,
          gender: "OTHER",
          phone: "9000000101",
          address: "Synth Address",
          emergencyContactName: "EC",
          emergencyContactPhone: "9000000102",
        },
      });
      await tx.mentalHealthNote.create({
        data: {
          id: `mhn_s3_${runTag}`,
          organizationId: orgId,
          facilityId: facId,
          patientId: patId,
          doctorId: docId,
          authorUserId: docUserId,
          noteBody,
          contentSha256: noteSha,
          crisisFlag: false,
        },
      });
    });
  });

  afterAll(async () => {
    await ownerPrisma.$transaction(async (tx) => {
      await tx.facilityMembership.updateMany({
        where: { userId: { in: [poUserId, docUserId] } },
        data: { active: false },
      });
      await tx.user.updateMany({
        where: { id: { in: [poUserId, docUserId] } },
        data: { active: false },
      });
    });
    await appPrisma?.$disconnect();
    await ownerPrisma.$disconnect();
  });

  it("persists all 5 new UserRole enum values and proves PRIVACY_OFFICER reads 0 MentalHealthNote rows even via hims_app", async () => {
    const roles = await ownerPrisma.$queryRaw<Array<{ enumlabel: string }>>`
      SELECT e.enumlabel
      FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'UserRole'
    `;
    const labels = roles.map((r) => r.enumlabel);
    for (const r of ["NURSE", "PHARMACIST", "LAB_TECH", "BILLING_CLERK", "PRIVACY_OFFICER"]) {
      expect(labels).toContain(r);
    }

    // PRIVACY_OFFICER runs with empty app.current_doctor_id -> MUST see 0 MentalHealthNote rows.
    const poRows = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.current_org_id', ${orgId}, true),
          set_config('app.current_facility_id', ${facId}, true),
          set_config('app.current_user_id', ${poUserId}, true),
          set_config('app.current_doctor_id', '', true)
      `;
      return tx.mentalHealthNote.findMany({ where: { patientId: patId } });
    });
    expect(poRows).toHaveLength(0);

    // Self-grant MUST still be blocked by anti-self-grant CHECK/RLS for PRIVACY_OFFICER too.
    await expect(
      appPrisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT
            set_config('app.current_org_id', ${orgId}, true),
            set_config('app.current_facility_id', ${facId}, true),
            set_config('app.current_user_id', ${poUserId}, true),
            set_config('app.current_doctor_id', '', true)
        `;
        return tx.mentalHealthAccessGrant.create({
          data: {
            id: `mhg_self_${runTag}`,
            organizationId: orgId,
            facilityId: facId,
            patientId: patId,
            granteeUserId: poUserId,
            grantedByUserId: poUserId,
            justification: "Attempted self-grant must fail",
            expiresAt: new Date(Date.now() + 3600_000),
          },
        });
      })
    ).rejects.toThrow();

    // Treating clinician still reads their own note cleanly.
    const docRows = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.current_org_id', ${orgId}, true),
          set_config('app.current_facility_id', ${facId}, true),
          set_config('app.current_user_id', ${docUserId}, true),
          set_config('app.current_doctor_id', ${docId}, true)
      `;
      return tx.mentalHealthNote.findMany({ where: { patientId: patId } });
    });
    expect(docRows).toHaveLength(1);
    expect(docRows[0].noteBody).toBe(noteBody);
  });
});
