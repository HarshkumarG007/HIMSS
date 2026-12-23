import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import { DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
} from "./pg-test-helper";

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
let auditReaderPrisma!: PrismaClient;

const runTag = randomUUID().slice(0, 8);
const orgAId = `org_rls_a_${runTag}`;
const facAId = `fac_rls_a_${runTag}`;
const depAId = `dep_rls_a_${runTag}`;

const orgBId = `org_rls_b_${runTag}`;
const facBId = `fac_rls_b_${runTag}`;
const depBId = `dep_rls_b_${runTag}`;

const createdUserIds: string[] = [];
const createdDoctorIds: string[] = [];
const createdPatientIds: string[] = [];
const createdAuditIds: string[] = [];
const createdExportIds: string[] = [];

async function withTenant<T>(
  client: PrismaClient,
  orgId: string,
  facId: string,
  userId: string,
  fn: (tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]) => Promise<T>
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${orgId}, true),
        set_config('app.current_facility_id', ${facId}, true),
        set_config('app.current_user_id', ${userId}, true)
    `;
    return fn(tx);
  });
}

describe("Phase 17 Step 2 — Adversarial Multi-Tenant RLS Isolation Suite (hims_app / hims_audit_reader)", () => {
  let patAId = "";
  let patBId = "";
  let dualDocUserId = "";
  let docAId = "";
  let docBId = "";
  let anonAuditId = "";
  let audAId = "";
  let audBId = "";
  let expAId = "";
  let expBId = "";
  let orgAAdminId = "";
  let orgBEmail = "";

  beforeAll(async () => {
    const parsed = new URL(ownerUrl);
    const isLocal = LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
    const explicitAppUrl = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReaderUrl = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;

    if (explicitAppUrl && explicitReaderUrl) {
      appPrisma = createPgPrismaClient(explicitAppUrl, { max: 1, connectionTimeoutMillis: 5_000 });
      auditReaderPrisma = createPgPrismaClient(explicitReaderUrl, { max: 1, connectionTimeoutMillis: 5_000 });
    } else if (isLocal) {
      const appPw = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
      const audPw = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
      appPrisma = createPgPrismaClient(deriveLocalRoleUrl(ownerUrl, "hims_app", appPw), {
        max: 1,
        connectionTimeoutMillis: 5_000,
      });
      auditReaderPrisma = createPgPrismaClient(
        deriveLocalRoleUrl(ownerUrl, "hims_audit_reader", audPw),
        { max: 1, connectionTimeoutMillis: 5_000 }
      );
    } else {
      throw new Error(
        "Set PG_APP_TEST_DATABASE_URL and PG_AUDIT_READER_TEST_DATABASE_URL when running tenant-rls.pg.test.ts against remote Postgres"
      );
    }

    // Confirm runtime & reader roles strictly enforce RLS (NOBYPASSRLS)
    const [appRole] = await appPrisma.$queryRaw<Array<{ rolname: string; rolbypassrls: boolean; rolsuper: boolean }>>`
      SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user
    `;
    expect(appRole?.rolname).toBe("hims_app");
    expect(appRole?.rolbypassrls).toBe(false);
    expect(appRole?.rolsuper).toBe(false);

    const [readerRole] = await auditReaderPrisma.$queryRaw<Array<{ rolname: string; rolbypassrls: boolean; rolsuper: boolean }>>`
      SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user
    `;
    expect(readerRole?.rolname).toBe("hims_audit_reader");
    expect(readerRole?.rolbypassrls).toBe(false);
    expect(readerRole?.rolsuper).toBe(false);

    // Seed two completely isolated synthetic tenants via ownerPrisma
    const pwHash = await hashPassword("TenantTest@123");
    await ownerPrisma.organization.createMany({
      data: [
        { id: orgAId, slug: `rls-org-a-${runTag}`, name: `RLS Hospital A ${runTag}`, active: true },
        { id: orgBId, slug: `rls-org-b-${runTag}`, name: `RLS Hospital B ${runTag}`, active: true },
      ],
    });
    await ownerPrisma.facility.createMany({
      data: [
        { id: facAId, organizationId: orgAId, code: "A1", name: "Facility A", active: true },
        { id: facBId, organizationId: orgBId, code: "B1", name: "Facility B", active: true },
      ],
    });
    await ownerPrisma.department.createMany({
      data: [
        { id: depAId, organizationId: orgAId, facilityId: facAId, code: "OPD", name: "OPD A", active: true },
        { id: depBId, organizationId: orgBId, facilityId: facBId, code: "OPD", name: "OPD B", active: true },
      ],
    });

    const orgAAdmin = await ownerPrisma.user.create({
      data: {
        name: "Admin Org A",
        email: `admin-a-${runTag}@rls.test`,
        passwordHash: pwHash,
        role: "ADMIN",
        active: true,
      },
    });
    orgAAdminId = orgAAdmin.id;
    createdUserIds.push(orgAAdmin.id);

    orgBEmail = `admin-b-${runTag}@rls.test`;
    const orgBAdmin = await ownerPrisma.user.create({
      data: {
        name: "Admin Org B",
        email: orgBEmail,
        passwordHash: pwHash,
        role: "ADMIN",
        active: true,
      },
    });
    createdUserIds.push(orgBAdmin.id);

    const dualUser = await ownerPrisma.user.create({
      data: {
        name: "Dr Dual Facility",
        email: `dr-dual-${runTag}@rls.test`,
        passwordHash: pwHash,
        role: "DOCTOR",
        active: true,
      },
    });
    dualDocUserId = dualUser.id;
    createdUserIds.push(dualUser.id);

    await ownerPrisma.facilityMembership.createMany({
      data: [
        {
          userId: orgAAdmin.id,
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          role: "ADMIN",
          active: true,
        },
        {
          userId: orgBAdmin.id,
          organizationId: orgBId,
          facilityId: facBId,
          departmentId: depBId,
          role: "ADMIN",
          active: true,
        },
        {
          userId: dualUser.id,
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          role: "DOCTOR",
          active: true,
        },
        {
          userId: dualUser.id,
          organizationId: orgBId,
          facilityId: facBId,
          departmentId: depBId,
          role: "DOCTOR",
          active: true,
        },
      ],
    });

    const docA = await ownerPrisma.doctor.create({
      data: {
        organizationId: orgAId,
        facilityId: facAId,
        userId: dualUser.id,
        name: "Dr Dual (Fac A)",
        department: "OPD A",
        speciality: "General",
        phone: "+91-98000-00101",
        email: `dr-dual-a-${runTag}@rls.test`,
        availability: "Mon-Wed",
        consultationFeePaise: 50000,
      },
    });
    const docB = await ownerPrisma.doctor.create({
      data: {
        organizationId: orgBId,
        facilityId: facBId,
        userId: dualUser.id,
        name: "Dr Dual (Fac B)",
        department: "OPD B",
        speciality: "General",
        phone: "+91-98000-00102",
        email: `dr-dual-b-${runTag}@rls.test`,
        availability: "Thu-Sat",
        consultationFeePaise: 60000,
      },
    });
    docAId = docA.id;
    docBId = docB.id;
    createdDoctorIds.push(docA.id, docB.id);

    // Same UHID allowed in distinct organizations (tenant-scoped uniqueness!)
    const patA = await ownerPrisma.patient.create({
      data: {
        organizationId: orgAId,
        facilityId: facAId,
        uhid: `RLS-SHARED-${runTag}`,
        fullName: `Alpha Tenant Patient ${runTag}`,
        canonicalName: `alpha tenant patient ${runTag}`,
        ageYears: 31,
        gender: "FEMALE",
        phone: "+91-98100-11111",
        canonicalPhone: "9810011111",
        address: "Hospital A Confidential Address",
        emergencyContactName: "Kin A",
        emergencyContactPhone: "+91-98100-11112",
      },
    });
    const patB = await ownerPrisma.patient.create({
      data: {
        organizationId: orgBId,
        facilityId: facBId,
        uhid: `RLS-SHARED-${runTag}`,
        fullName: `Beta Tenant Patient ${runTag}`,
        canonicalName: `beta tenant patient ${runTag}`,
        ageYears: 42,
        gender: "MALE",
        phone: "+91-98200-22222",
        canonicalPhone: "9820022222",
        address: "Hospital B Secret Address",
        emergencyContactName: "Kin B",
        emergencyContactPhone: "+91-98200-22223",
      },
    });
    patAId = patA.id;
    patBId = patB.id;
    createdPatientIds.push(patA.id, patB.id);

    const audA = await ownerPrisma.auditLog.create({
      data: {
        organizationId: orgAId,
        facilityId: facAId,
        actorUserId: orgAAdmin.id,
        action: "RLS_TEST_EVENT_A",
        entityType: "Patient",
        entityId: patA.id,
        details: { tenant: "A" },
      },
    });
    const audB = await ownerPrisma.auditLog.create({
      data: {
        organizationId: orgBId,
        facilityId: facBId,
        actorUserId: orgBAdmin.id,
        action: "RLS_TEST_EVENT_B",
        entityType: "Patient",
        entityId: patB.id,
        details: { tenant: "B" },
      },
    });
    const anonAud = await ownerPrisma.auditLog.create({
      data: {
        organizationId: null,
        facilityId: null,
        actorUserId: null,
        action: "LOGIN_FAILED",
        entityType: "User",
        entityId: "unknown",
        details: { attemptedEmail: `anon-${runTag}@rls.test`, actorType: "ANONYMOUS" },
      },
    });
    audAId = audA.id;
    audBId = audB.id;
    anonAuditId = anonAud.id;
    createdAuditIds.push(audA.id, audB.id, anonAud.id);

    const expA = await ownerPrisma.auditExport.create({
      data: {
        organizationId: orgAId,
        facilityId: facAId,
        actorUserId: orgAAdmin.id,
        mode: "unsigned",
        recordCount: 1,
        totalRecords: 1,
        truncated: false,
        startSeq: 0,
        lastSeq: audA.seq,
        lastRecordHash: audA.recordHash,
        status: "COMPLETE",
      },
    });
    const expB = await ownerPrisma.auditExport.create({
      data: {
        organizationId: orgBId,
        facilityId: facBId,
        actorUserId: orgBAdmin.id,
        mode: "unsigned",
        recordCount: 1,
        totalRecords: 1,
        truncated: false,
        startSeq: 0,
        lastSeq: audB.seq,
        lastRecordHash: audB.recordHash,
        status: "COMPLETE",
      },
    });
    expAId = expA.id;
    expBId = expB.id;
    createdExportIds.push(expA.id, expB.id);
  }, 60_000);

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
          if (createdExportIds.length > 0) {
            await tx.auditExport.deleteMany({ where: { id: { in: createdExportIds } } });
          }
          if (createdAuditIds.length > 0) {
            await tx.auditLog.deleteMany({
              where: {
                OR: [
                  { id: { in: createdAuditIds } },
                  { organizationId: { in: [orgAId, orgBId] } },
                ],
              },
            });
          } else {
            await tx.auditLog.deleteMany({
              where: { organizationId: { in: [orgAId, orgBId] } },
            });
          }
          if (createdPatientIds.length > 0) {
            await tx.patient.deleteMany({ where: { id: { in: createdPatientIds } } });
          }
          if (createdDoctorIds.length > 0) {
            await tx.doctor.deleteMany({ where: { id: { in: createdDoctorIds } } });
          }
          await tx.facilityMembership.deleteMany({
            where: { organizationId: { in: [orgAId, orgBId] } },
          });
          if (createdUserIds.length > 0) {
            await tx.user.deleteMany({ where: { id: { in: createdUserIds } } });
          }
          await tx.department.deleteMany({ where: { id: { in: [depAId, depBId] } } });
          await tx.facility.deleteMany({ where: { id: { in: [facAId, facBId] } } });
          await tx.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
        },
        { maxWait: 10_000, timeout: 45_000 }
      );
    } finally {
      await Promise.all([
        ownerPrisma.$disconnect(),
        appPrisma.$disconnect(),
        auditReaderPrisma.$disconnect(),
      ]);
    }
  });

  it("1. Fails closed on missing tenant context (0 rows on SELECT, 42501 on INSERT)", async () => {
    const patients = await appPrisma.patient.findMany();
    expect(patients).toEqual([]);
    const audits = await appPrisma.auditLog.findMany();
    expect(audits).toEqual([]);
    const users = await appPrisma.user.findMany();
    expect(users).toEqual([]);

    await expect(
      appPrisma.patient.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          uhid: `RLS-DENY-${runTag}`,
          fullName: "Blocked Insert",
          canonicalName: "blocked insert",
          ageYears: 20,
          gender: "MALE",
          phone: "+91-99999-00001",
          canonicalPhone: "9999900001",
          address: "Denied Street",
          emergencyContactName: "Kin",
          emergencyContactPhone: "+91-99999-00002",
        },
      })
    ).rejects.toThrow(/42501|row-level security/i);
  });

  it("2. Fails closed on invalid/unknown organization ID", async () => {
    const rows = await withTenant(
      appPrisma,
      "org_nonexistent_zzz",
      "fac_nonexistent_zzz",
      "",
      (tx) => tx.patient.findMany()
    );
    expect(rows).toEqual([]);

    await expect(
      withTenant(appPrisma, "org_nonexistent_zzz", facAId, "", (tx) =>
        tx.patient.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            uhid: `RLS-SPOOF-${runTag}`,
            fullName: "Cross Tenant Insert",
            canonicalName: "cross tenant insert",
            ageYears: 25,
            gender: "MALE",
            phone: "+91-99999-00003",
            canonicalPhone: "9999900003",
            address: "Spoof Street",
            emergencyContactName: "Kin",
            emergencyContactPhone: "+91-99999-00004",
          },
        })
      )
    ).rejects.toThrow(/42501|row-level security/i);
  });

  it("3. Blocks cross-tenant patient lookup by exact known ID and cross-tenant UPDATE/DELETE (0 rows)", async () => {
    const crossRead = await withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
      tx.patient.findUnique({ where: { id: patBId } })
    );
    expect(crossRead).toBeNull();

    const visiblePatients = await withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
      tx.patient.findMany({ select: { id: true } })
    );
    expect(visiblePatients.map((p) => p.id)).toEqual([patAId]);

    const crossUpdate = await withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
      tx.patient.updateMany({
        where: { id: patBId },
        data: { address: "TAMPERED_BY_ORG_A" },
      })
    );
    expect(crossUpdate.count).toBe(0);

    // Verify Org B patient was untouched
    const patBAfter = await ownerPrisma.patient.findUniqueOrThrow({ where: { id: patBId } });
    expect(patBAfter.address).toBe("Hospital B Secret Address");

    // Runtime DELETE is denied at privilege level too
    await expect(
      withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
        tx.patient.deleteMany({ where: { id: patBId } })
      )
    ).rejects.toThrow(/42501|permission denied/i);
  });

  it("4. Zero tenant context leakage across sequential transactions on a single pooled connection (max: 1)", async () => {
    // 1. Org A sees patA
    const aRows = await withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
      tx.patient.findMany({ select: { id: true } })
    );
    expect(aRows.map((r) => r.id)).toEqual([patAId]);

    // 2. Immediately following unset query on the SAME single physical connection sees 0 rows
    const unsetRows = await appPrisma.patient.findMany({ select: { id: true } });
    expect(unsetRows).toEqual([]);

    // 3. Immediately following Org B sees strictly patB
    const bRows = await withTenant(appPrisma, orgBId, facBId, "", (tx) =>
      tx.patient.findMany({ select: { id: true } })
    );
    expect(bRows.map((r) => r.id)).toEqual([patBId]);

    // 4. Aborted Org A tx must not leak Org A GUC into next query
    await expect(
      withTenant(appPrisma, orgAId, facAId, orgAAdminId, async (tx) => {
        await tx.patient.findMany();
        throw new Error("FORCE_TX_ROLLBACK");
      })
    ).rejects.toThrow("FORCE_TX_ROLLBACK");
    const afterAbortRows = await appPrisma.patient.findMany({ select: { id: true } });
    expect(afterAbortRows).toEqual([]);
  });

  it("5. Enforces dual-facility doctor isolation and immediate revocation on FacilityMembership deactivation", async () => {
    const ctxFacA = await appPrisma.$queryRaw<Array<{ doctor_id: string; active: boolean; facility_id: string }>>`
      SELECT doctor_id, active, facility_id
      FROM public.load_session_user_context(${dualDocUserId}, ${orgAId}, ${facAId})
    `;
    expect(ctxFacA[0]).toMatchObject({ doctor_id: docAId, active: true, facility_id: facAId });

    const ctxFacB = await appPrisma.$queryRaw<Array<{ doctor_id: string; active: boolean; facility_id: string }>>`
      SELECT doctor_id, active, facility_id
      FROM public.load_session_user_context(${dualDocUserId}, ${orgBId}, ${facBId})
    `;
    expect(ctxFacB[0]).toMatchObject({ doctor_id: docBId, active: true, facility_id: facBId });

    // Inside Fac A, doctor sees strictly Fac A patient & Fac A doctor profile
    const facAView = await withTenant(appPrisma, orgAId, facAId, dualDocUserId, async (tx) => ({
      patients: await tx.patient.findMany({ select: { id: true } }),
      doctors: await tx.doctor.findMany({ select: { id: true } }),
    }));
    expect(facAView.patients.map((p) => p.id)).toEqual([patAId]);
    expect(facAView.doctors.map((d) => d.id)).toEqual([docAId]);

    // Deactivate Fac B membership -> immediately inactive while Fac A remains active
    await ownerPrisma.facilityMembership.update({
      where: { userId_facilityId: { userId: dualDocUserId, facilityId: facBId } },
      data: { active: false },
    });
    try {
      const revokedB = await appPrisma.$queryRaw<Array<{ active: boolean }>>`
        SELECT active FROM public.load_session_user_context(${dualDocUserId}, ${orgBId}, ${facBId})
      `;
      const stillActiveA = await appPrisma.$queryRaw<Array<{ active: boolean }>>`
        SELECT active FROM public.load_session_user_context(${dualDocUserId}, ${orgAId}, ${facAId})
      `;
      expect(revokedB[0]?.active).toBe(false);
      expect(stillActiveA[0]?.active).toBe(true);
    } finally {
      await ownerPrisma.facilityMembership.update({
        where: { userId_facilityId: { userId: dualDocUserId, facilityId: facBId } },
        data: { active: true },
      });
    }
  });

  it("6. Scopes AuditLog, AuditExport, and hims_audit_reader strictly per tenant and hides anonymous NULL-tenant failures", async () => {
    // Unset reader -> 0 rows
    expect(await auditReaderPrisma.auditLog.findMany()).toEqual([]);
    expect(await auditReaderPrisma.auditExport.findMany()).toEqual([]);

    // Reader scoped to Org A sees ONLY audAId / expAId (never Org B or anonAuditId)
    const readerA = await withTenant(auditReaderPrisma, orgAId, facAId, "", async (tx) => ({
      logs: await tx.auditLog.findMany({ select: { id: true } }),
      exports: await tx.auditExport.findMany({ select: { id: true } }),
    }));
    expect(readerA.logs.map((r) => r.id)).toEqual([audAId]);
    expect(readerA.logs.map((r) => r.id)).not.toContain(audBId);
    expect(readerA.logs.map((r) => r.id)).not.toContain(anonAuditId);
    expect(readerA.exports.map((r) => r.id)).toEqual([expAId]);
    expect(readerA.exports.map((r) => r.id)).not.toContain(expBId);

    // Direct NULL-tenant AuditLog insert by hims_app is denied (must use narrow SECURITY DEFINER RPC)
    await expect(
      withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
        tx.auditLog.create({
          data: {
            organizationId: null,
            facilityId: null,
            actorUserId: null,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: "spoof-anon",
            details: { attemptedEmail: "spoof@rls.test" },
          },
        })
      )
    ).rejects.toThrow(/42501|row-level security/i);

    // Narrow SECURITY DEFINER RPC succeeds for pre-auth login failure and stays invisible to tenants
    const rpcAnonId = `aud_rpc_anon_${runTag}`;
    createdAuditIds.push(rpcAnonId);
    await appPrisma.$executeRaw`
      SELECT public.record_anonymous_login_failure(
        ${rpcAnonId},
        ${`anon-rpc-${runTag}@rls.test`},
        ${"198.51.100.77"},
        ${"INVALID_PASSWORD"},
        ${"LOGIN_FAILED"},
        ${null}
      )
    `;
    const rpcVisibleInOrgA = await withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
      tx.auditLog.findUnique({ where: { id: rpcAnonId } })
    );
    expect(rpcVisibleInOrgA).toBeNull();
    const rpcExistsForOwner = await ownerPrisma.auditLog.findUnique({ where: { id: rpcAnonId } });
    expect(rpcExistsForOwner).toMatchObject({ id: rpcAnonId, organizationId: null, facilityId: null });
  });

  it("7. Enforces atomic create_user_with_membership tenant guard and cross-tenant department rejection", async () => {
    // Cross-tenant departmentId binding MUST be rejected
    await expect(
      withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
        tx.$queryRaw`
          SELECT * FROM public.create_user_with_membership(
            ${`u_xdep_${runTag}`},
            ${`fm_xdep_${runTag}`},
            ${"Cross Dep User"},
            ${`xdep-${runTag}@rls.test`},
            ${"hash"},
            ${"RECEPTION"}::"UserRole",
            true,
            ${depBId}
          )
        `
      )
    ).rejects.toThrow(/42501|Active department does not belong to active tenant/i);

    // Duplicate email belonging to Org B fails with unique violation (23505) without returning Org B row
    await expect(
      withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
        tx.$queryRaw`
          SELECT * FROM public.create_user_with_membership(
            ${`u_dup_${runTag}`},
            ${`fm_dup_${runTag}`},
            ${"Dup Email Probe"},
            ${orgBEmail},
            ${"hash"},
            ${"RECEPTION"}::"UserRole",
            true,
            ${depAId}
          )
        `
      )
    ).rejects.toThrow(/23505|unique|duplicate/i);

    // Valid creation inside Org A succeeds atomically and stays invisible from Org B
    const newUserId = `u_ok_${runTag}`;
    const newMemId = `fm_ok_${runTag}`;
    createdUserIds.push(newUserId);
    const created = await withTenant(appPrisma, orgAId, facAId, orgAAdminId, (tx) =>
      tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.create_user_with_membership(
          ${newUserId},
          ${newMemId},
          ${"Scoped Staff"},
          ${`scoped-${runTag}@rls.test`},
          ${"hash"},
          ${"RECEPTION"}::"UserRole",
          true,
          ${depAId}
        )
      `
    );
    expect(created[0]?.id).toBe(newUserId);

    const visibleInB = await withTenant(appPrisma, orgBId, facBId, "", (tx) =>
      tx.user.findUnique({ where: { id: newUserId } })
    );
    expect(visibleInB).toBeNull();
  });

  it("8. Confirms default synthetic tenant remains intact and owner role BYPASSRLS boundary is explicit", async () => {
    const defaultPatients = await withTenant(
      appPrisma,
      DEFAULT_ORG_ID,
      DEFAULT_FACILITY_ID,
      "",
      (tx) => tx.patient.count()
    );
    expect(defaultPatients).toBeGreaterThanOrEqual(4);

    // Documented honesty check: Neon neondb_owner holds rolbypassrls=true, so FORCE RLS does NOT confine owner connections
    const [ownerRole] = await ownerPrisma.$queryRaw<Array<{ rolname: string; rolbypassrls: boolean }>>`
      SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname = current_user
    `;
    expect(ownerRole?.rolname).toBeDefined();
    if (ownerRole?.rolbypassrls) {
      const ownerAllPatients = await ownerPrisma.patient.count();
      expect(ownerAllPatients).toBeGreaterThanOrEqual(defaultPatients + 2);
    }
  });
});
