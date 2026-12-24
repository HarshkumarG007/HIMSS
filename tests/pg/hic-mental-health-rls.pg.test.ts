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

let appPrisma!: PrismaClient; // max: 1 to prove zero connection-pool GUC leakage

const runTag = randomUUID().slice(0, 8);
const orgAId = `org_mhr_${runTag}`;
const facAId = `fac_mhr_${runTag}`;
const orgBId = `org_mhb_${runTag}`;
const facBId = `fac_mhb_${runTag}`;

const adminUserId = `u_mha_${runTag}`;
const treatingUserId = `u_mht_${runTag}`;
const otherDocUserId = `u_mho_${runTag}`;
const orgBDocUserId = `u_mhb_${runTag}`;

const treatingDoctorId = `d_mht_${runTag}`;
const otherDoctorId = `d_mho_${runTag}`;
const orgBDoctorId = `d_mhb_${runTag}`;

const patientAId = `p_mha_${runTag}`;
const noteBody = `CONFIDENTIAL_SYNTH_NOTE_${runTag}_DO_NOT_LEAK`;
const noteSha = createHash("sha256").update(noteBody, "utf8").digest("hex");

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

async function withMhContext<T>(
  orgId: string,
  facId: string,
  userId: string,
  doctorId: string,
  fn: (tx: Tx) => Promise<T>
): Promise<T> {
  return appPrisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${orgId}, true),
        set_config('app.current_facility_id', ${facId}, true),
        set_config('app.current_user_id', ${userId}, true),
        set_config('app.current_doctor_id', ${doctorId}, true)
    `;
    return fn(tx);
  });
}

describe("Phase 21 — Real PostgreSQL 18 MentalHealthNote & Grant RLS (hims_app NOBYPASSRLS)", () => {
  let noteId = "";
  let activeGrantId = "";
  let carePlanId = "";

  beforeAll(async () => {
    const parsed = new URL(ownerUrl);
    const isLocal = LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
    const explicitAppUrl = process.env.PG_APP_TEST_DATABASE_URL;
    if (explicitAppUrl) {
      appPrisma = createPgPrismaClient(explicitAppUrl, { max: 1, connectionTimeoutMillis: 5_000 });
    } else if (isLocal) {
      const appPw = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
      appPrisma = createPgPrismaClient(deriveLocalRoleUrl(ownerUrl, "hims_app", appPw), {
        max: 1,
        connectionTimeoutMillis: 5_000,
      });
    } else {
      throw new Error("Set PG_APP_TEST_DATABASE_URL when running against remote Postgres.");
    }

    const pwHash = await hashPassword("Synthetic!Pass123");

    await ownerPrisma.organization.createMany({
      data: [
        { id: orgAId, slug: `mh-rls-a-${runTag}`, name: `MH RLS Org A ${runTag}` },
        { id: orgBId, slug: `mh-rls-b-${runTag}`, name: `MH RLS Org B ${runTag}` },
      ],
    });
    await ownerPrisma.facility.createMany({
      data: [
        { id: facAId, organizationId: orgAId, code: `MHA_${runTag}`, name: "MH Facility A" },
        { id: facBId, organizationId: orgBId, code: `MHB_${runTag}`, name: "MH Facility B" },
      ],
    });
    await ownerPrisma.user.createMany({
      data: [
        { id: adminUserId, name: "MH Admin", email: `mha-${runTag}@rls.invalid`, passwordHash: pwHash, role: "ADMIN" },
        { id: treatingUserId, name: "Dr Treating", email: `mht-${runTag}@rls.invalid`, passwordHash: pwHash, role: "DOCTOR" },
        { id: otherDocUserId, name: "Dr Other", email: `mho-${runTag}@rls.invalid`, passwordHash: pwHash, role: "DOCTOR" },
        { id: orgBDocUserId, name: "Dr OrgB", email: `mhb-${runTag}@rls.invalid`, passwordHash: pwHash, role: "DOCTOR" },
      ],
    });
    await ownerPrisma.facilityMembership.createMany({
      data: [
        { id: `fm_mha_${runTag}`, userId: adminUserId, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
        { id: `fm_mht_${runTag}`, userId: treatingUserId, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
        { id: `fm_mho_${runTag}`, userId: otherDocUserId, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
        { id: `fm_mhb_${runTag}`, userId: orgBDocUserId, organizationId: orgBId, facilityId: facBId, role: "DOCTOR" },
      ],
    });
    await ownerPrisma.doctor.createMany({
      data: [
        {
          id: treatingDoctorId,
          organizationId: orgAId,
          facilityId: facAId,
          userId: treatingUserId,
          name: "Dr Treating",
          department: "Mental Health",
          speciality: "Psychiatry",
          phone: "9876500001",
          email: `mht-${runTag}@rls.invalid`,
          availability: "Mon-Fri",
          practitionerType: "MENTAL_HEALTH",
        },
        {
          id: otherDoctorId,
          organizationId: orgAId,
          facilityId: facAId,
          userId: otherDocUserId,
          name: "Dr Other",
          department: "General",
          speciality: "General Medicine",
          phone: "9876500002",
          email: `mho-${runTag}@rls.invalid`,
          availability: "Mon-Fri",
          practitionerType: "ALLOPATHIC",
        },
        {
          id: orgBDoctorId,
          organizationId: orgBId,
          facilityId: facBId,
          userId: orgBDocUserId,
          name: "Dr OrgB",
          department: "Mental Health",
          speciality: "Psychiatry",
          phone: "9876500003",
          email: `mhb-${runTag}@rls.invalid`,
          availability: "Mon-Fri",
          practitionerType: "MENTAL_HEALTH",
        },
      ],
    });
    await ownerPrisma.patient.create({
      data: {
        id: patientAId,
        organizationId: orgAId,
        facilityId: facAId,
        uhid: `MHR-${runTag}-001`,
        fullName: "Synthetic MH Patient",
        canonicalName: "synthetic mh patient",
        ageYears: 34,
        gender: "FEMALE",
        phone: "9876599999",
        canonicalPhone: "9876599999",
        address: "Synthetic Address",
        emergencyContactName: "Synth Kin",
        emergencyContactPhone: "9876599998",
      },
    });
  });

  afterAll(async () => {
    // Deactivate synthetic fixture users/memberships so Pass 2 suites (e.g. gate2-concurrency
    // last-active-ADMIN check) never see leftover active ADMIN rows. Append-only clinical rows stay intact.
    await ownerPrisma.facilityMembership.updateMany({
      where: { userId: { in: [adminUserId, treatingUserId, otherDocUserId, orgBDocUserId] } },
      data: { active: false },
    });
    await ownerPrisma.user.updateMany({
      where: { id: { in: [adminUserId, treatingUserId, otherDocUserId, orgBDocUserId] } },
      data: { active: false },
    });
    await appPrisma.$disconnect();
    await ownerPrisma.$disconnect();
  });

  it("confirms hims_app is NOBYPASSRLS and allows treating doctor INSERT+SELECT", async () => {
    const [role] = await appPrisma.$queryRaw<Array<{ rolbypassrls: boolean; rolsuper: boolean }>>`
      SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user
    `;
    expect(role?.rolbypassrls).toBe(false);
    expect(role?.rolsuper).toBe(false);

    const created = await withMhContext(
      orgAId,
      facAId,
      treatingUserId,
      treatingDoctorId,
      (tx) =>
        tx.mentalHealthNote.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            patientId: patientAId,
            doctorId: treatingDoctorId,
            authorUserId: treatingUserId,
            noteBody,
            contentSha256: noteSha,
            crisisFlag: false,
          },
          select: { id: true, noteBody: true },
        })
    );
    noteId = created.id;
    expect(created.noteBody).toBe(noteBody);

    const seenByTreating = await withMhContext(
      orgAId,
      facAId,
      treatingUserId,
      treatingDoctorId,
      (tx) => tx.mentalHealthNote.findMany({ where: { patientId: patientAId } })
    );
    expect(seenByTreating).toHaveLength(1);
    expect(seenByTreating[0]?.id).toBe(noteId);
  });

  it("returns 0 MentalHealthNote rows for standing ADMIN, non-treating DOCTOR, unset GUC, and cross-tenant org", async () => {
    const adminRows = await withMhContext(orgAId, facAId, adminUserId, "", (tx) =>
      tx.mentalHealthNote.findMany({ where: { patientId: patientAId } })
    );
    expect(adminRows).toEqual([]);

    const otherDocRows = await withMhContext(orgAId, facAId, otherDocUserId, otherDoctorId, (tx) =>
      tx.mentalHealthNote.findMany({ where: { patientId: patientAId } })
    );
    expect(otherDocRows).toEqual([]);

    // Unset GUCs fail closed
    const unsetRows = await appPrisma.mentalHealthNote.findMany({ where: { patientId: patientAId } });
    expect(unsetRows).toEqual([]);

    // Even if Org B spoofs app.current_doctor_id to treatingDoctorId, org/facility predicate blocks access
    const crossTenantRows = await withMhContext(
      orgBId,
      facBId,
      orgBDocUserId,
      treatingDoctorId,
      (tx) => tx.mentalHealthNote.findMany({ where: { patientId: patientAId } })
    );
    expect(crossTenantRows).toEqual([]);
  });

  it("enforces MentalHealthNote INSERT identity binding and crisis escalation CHECK constraint", async () => {
    await expect(
      withMhContext(orgAId, facAId, otherDocUserId, otherDoctorId, (tx) =>
        tx.mentalHealthNote.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            patientId: patientAId,
            doctorId: treatingDoctorId, // spoofed!
            authorUserId: otherDocUserId,
            noteBody: "Spoofed treating doctor note",
            contentSha256: "b".repeat(64),
          },
        })
      )
    ).rejects.toThrow();

    await expect(
      withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
        tx.mentalHealthNote.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            patientId: patientAId,
            doctorId: treatingDoctorId,
            authorUserId: treatingUserId,
            noteBody: "Crisis without escalation must fail CHECK",
            contentSha256: "c".repeat(64),
            crisisFlag: true,
          },
        })
      )
    ).rejects.toThrow();
  });

  it("enforces MentalHealthAccessGrant anti-self-grant CHECK/RLS and scoped active/revoked/expired visibility", async () => {
    const now = new Date();
    const plus2h = new Date(now.getTime() + 2 * 3600 * 1000);

    // Self-grant blocked at DB CHECK + RLS WITH CHECK
    await expect(
      withMhContext(orgAId, facAId, otherDocUserId, otherDoctorId, (tx) =>
        tx.mentalHealthAccessGrant.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            patientId: patientAId,
            granteeUserId: otherDocUserId,
            grantedByUserId: otherDocUserId,
            justification: "Self-grant attempt must be blocked",
            grantedAt: now,
            expiresAt: plus2h,
          },
        })
      )
    ).rejects.toThrow();

    // Spoofing grantedByUserId <> app.current_user_id blocked by RLS
    await expect(
      withMhContext(orgAId, facAId, otherDocUserId, otherDoctorId, (tx) =>
        tx.mentalHealthAccessGrant.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            patientId: patientAId,
            granteeUserId: otherDocUserId,
            grantedByUserId: treatingUserId,
            justification: "Spoofed granter attempt must be blocked",
            grantedAt: now,
            expiresAt: plus2h,
          },
        })
      )
    ).rejects.toThrow();

    // Valid active grant lets otherDoc read MentalHealthNote
    const grant = await withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
      tx.mentalHealthAccessGrant.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          patientId: patientAId,
          granteeUserId: otherDocUserId,
          grantedByUserId: treatingUserId,
          justification: "Authorized peer psychiatric cross-cover",
          grantedAt: now,
          expiresAt: plus2h,
        },
        select: { id: true },
      })
    );
    activeGrantId = grant.id;

    const grantedRows = await withMhContext(orgAId, facAId, otherDocUserId, otherDoctorId, (tx) =>
      tx.mentalHealthNote.findMany({ where: { patientId: patientAId } })
    );
    expect(grantedRows).toHaveLength(1);
    expect(grantedRows[0]?.id).toBe(noteId);

    // Revoking immediately restores 0-row isolation
    await withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
      tx.mentalHealthAccessGrant.update({
        where: { id: activeGrantId },
        data: { revokedAt: new Date(), revokedByUserId: treatingUserId },
      })
    );
    const afterRevoke = await withMhContext(orgAId, facAId, otherDocUserId, otherDoctorId, (tx) =>
      tx.mentalHealthNote.findMany({ where: { patientId: patientAId } })
    );
    expect(afterRevoke).toEqual([]);

    // Expired grant grants 0 rows
    const pastGrant = new Date(now.getTime() - 2 * 3600 * 1000);
    const pastExp = new Date(now.getTime() - 3600 * 1000);
    await withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
      tx.mentalHealthAccessGrant.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          patientId: patientAId,
          granteeUserId: otherDocUserId,
          grantedByUserId: treatingUserId,
          justification: "Historical expired cross-cover grant",
          grantedAt: pastGrant,
          expiresAt: pastExp,
        },
      })
    );
    const afterExpiry = await withMhContext(orgAId, facAId, otherDocUserId, otherDoctorId, (tx) =>
      tx.mentalHealthNote.findMany({ where: { patientId: patientAId } })
    );
    expect(afterExpiry).toEqual([]);
  });

  it("denies UPDATE and DELETE on append-only MentalHealthNote and CarePlan under hims_app", async () => {
    const plan = await withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
      tx.carePlan.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          patientId: patientAId,
          serviceCategory: "NUTRITION_DIETETICS",
          authorUserId: treatingUserId,
          title: "Synthetic Nutrition Plan",
          summary: "Append-only PG immutability probe",
        },
        select: { id: true },
      })
    );
    carePlanId = plan.id;

    await expect(
      withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
        tx.$executeRaw`UPDATE public."MentalHealthNote" SET "noteBody" = 'tampered' WHERE "id" = ${noteId}`
      )
    ).rejects.toThrow();

    await expect(
      withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
        tx.$executeRaw`DELETE FROM public."MentalHealthNote" WHERE "id" = ${noteId}`
      )
    ).rejects.toThrow();

    await expect(
      withMhContext(orgAId, facAId, treatingUserId, treatingDoctorId, (tx) =>
        tx.$executeRaw`UPDATE public."CarePlan" SET "title" = 'tampered' WHERE "id" = ${carePlanId}`
      )
    ).rejects.toThrow();
  });
});
