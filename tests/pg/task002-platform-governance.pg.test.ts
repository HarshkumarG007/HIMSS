import { afterAll, describe, expect, it } from "vitest";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const ownerPrisma = createTestPrismaClient();
const appUrl = process.env.PG_APP_TEST_DATABASE_URL;
const appPrisma = appUrl ? createPgPrismaClient(appUrl) : null;

async function execAsAppTenant<T>(
  fn: (tx: Parameters<Parameters<typeof ownerPrisma.$transaction>[0]>[0]) => Promise<T>
): Promise<T> {
  if (appPrisma) {
    return appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.current_org_id', 'org_default', true),
          set_config('app.current_facility_id', 'fac_default', true),
          set_config('app.current_user_id', 'u_admin', true),
          set_config('app.platform_principal_id', '', true)
      `;
      return fn(tx);
    });
  }
  return ownerPrisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE "hims_app"');
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', 'org_default', true),
        set_config('app.current_facility_id', 'fac_default', true),
        set_config('app.current_user_id', 'u_admin', true),
        set_config('app.platform_principal_id', '', true)
    `;
    return fn(tx);
  });
}

async function execAsAppPlatform<T>(
  principalId: string,
  fn: (tx: Parameters<Parameters<typeof ownerPrisma.$transaction>[0]>[0]) => Promise<T>
): Promise<T> {
  if (appPrisma) {
    return appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.platform_principal_id', ${principalId}, true),
          set_config('app.current_org_id', '', true),
          set_config('app.current_facility_id', '', true),
          set_config('app.current_user_id', '', true),
          set_config('app.current_doctor_id', '', true)
      `;
      return fn(tx);
    });
  }
  return ownerPrisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE "hims_app"');
    await tx.$queryRaw`
      SELECT
        set_config('app.platform_principal_id', ${principalId}, true),
        set_config('app.current_org_id', '', true),
        set_config('app.current_facility_id', '', true),
        set_config('app.current_user_id', '', true),
        set_config('app.current_doctor_id', '', true)
      `;
      return fn(tx);
  });
}

async function expectPgPermissionDenied(promise: Promise<unknown>) {
  await expect(promise).rejects.toThrow(
    /42501|permission denied|must be owner|append-only|immutable/i
  );
}

afterAll(async () => {
  await Promise.all([
    ownerPrisma.$disconnect(),
    appPrisma ? appPrisma.$disconnect() : Promise.resolve(),
  ]);
});

describe("TASK 002 — Platform Owner Control Plane (Real PostgreSQL 18, hims_app NOBYPASSRLS)", () => {
  it("isolates all 6 platform tables from hospital tenant GUCs and exposes all 17 default-denied feature policies", async () => {
    const rlsRows = await ownerPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT c.relname::text AS relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN (
          'PlatformOwner',
          'PlatformSession',
          'PlatformFeaturePolicy',
          'PlatformGlobalLockdown',
          'PlatformApprovalRequest',
          'PlatformAuditEvent'
        )
      ORDER BY c.relname
    `;
    expect(rlsRows).toHaveLength(6);
    for (const r of rlsRows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
    }

    // Hospital tenant transaction as hims_app MUST see 0 rows across PlatformFeaturePolicy & PlatformOwner
    const hospitalView = await execAsAppTenant(async (tx) => {
      const [policies, owners] = await Promise.all([
        tx.platformFeaturePolicy.findMany(),
        tx.platformOwner.findMany(),
      ]);
      return { policies: policies.length, owners: owners.length };
    });
    expect(hospitalView.policies).toBe(0);
    expect(hospitalView.owners).toBe(0);

    // Platform control plane transaction as hims_app sees all 17 deny-by-default innovation areas
    // AND sees 0 rows in hospital Patient table!
    const platView = await execAsAppPlatform("plat_pg_test_1", async (tx) => {
      const [policies, patients] = await Promise.all([
        tx.platformFeaturePolicy.findMany(),
        tx.patient.findMany(),
      ]);
      return {
        policyCount: policies.length,
        anyProdEnabled: policies.some((p) => p.prodEnabled),
        anyDemoEnabled: policies.some((p) => p.demoEnabled),
        patients: patients.length,
      };
    });
    expect(platView.policyCount).toBe(17);
    expect(platView.anyProdEnabled).toBe(false);
    expect(platView.anyDemoEnabled).toBe(false);
    expect(platView.patients).toBe(0);
  });

  it("enforces prod release-gate CHECK, dual-approval CHECK, append-only audit immutability, and pinned SECURITY DEFINER RPCs", async () => {
    // prodEnabled=true without releaseGateApproved MUST fail at PostgreSQL CHECK level
    await expect(
      execAsAppPlatform("plat_pg_test_2", (tx) =>
        tx.platformFeaturePolicy.update({
          where: { featureKey: "digital_nursing_emar" },
          data: { prodEnabled: true },
        })
      )
    ).rejects.toThrow();

    // PlatformAuditEvent UPDATE / DELETE must be denied by both ACL & trigger
    await expectPgPermissionDenied(
      execAsAppPlatform("plat_pg_test_2", (tx) =>
        tx.$executeRawUnsafe(`UPDATE "PlatformAuditEvent" SET "reason" = 'tamper'`)
      )
    );
    await expectPgPermissionDenied(
      execAsAppPlatform("plat_pg_test_2", (tx) =>
        tx.$executeRawUnsafe(`DELETE FROM "PlatformAuditEvent"`)
      )
    );

    // All 4 new SECURITY DEFINER RPCs pin search_path and block PUBLIC & hims_audit_reader
    const rpcs = await ownerPrisma.$queryRaw<
      Array<{
        proname: string;
        prosecdef: boolean;
        proconfig: string[] | null;
        pub_exec: boolean;
        reader_exec: boolean;
        app_exec: boolean;
      }>
    >`
      SELECT
        p.proname::text AS proname,
        p.prosecdef,
        p.proconfig,
        has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
        has_function_privilege('hims_audit_reader', p.oid, 'EXECUTE') AS reader_exec,
        has_function_privilege('hims_app', p.oid, 'EXECUTE') AS app_exec
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN (
          'lookup_platform_owner_by_email',
          'read_platform_session_by_hash',
          'evaluate_platform_feature_gate',
          'record_platform_anonymous_audit'
        )
      ORDER BY p.proname
    `;
    expect(rpcs).toHaveLength(4);
    for (const r of rpcs) {
      expect(r.prosecdef, r.proname).toBe(true);
      expect(r.proconfig, r.proname).toContain("search_path=public, pg_temp");
      expect(r.pub_exec, r.proname).toBe(false);
      expect(r.reader_exec, r.proname).toBe(false);
      expect(r.app_exec, r.proname).toBe(true);
    }

    // Read-only gate RPC returns fail-closed snapshot for unapproved feature
    const gate = await execAsAppTenant((tx) =>
      tx.$queryRaw<
        Array<{ feature_key: string; prod_enabled: boolean; release_gate_approved: boolean }>
      >`SELECT feature_key, prod_enabled, release_gate_approved FROM public.evaluate_platform_feature_gate('digital_nursing_emar')`
    );
    expect(gate).toHaveLength(1);
    expect(gate[0]?.prod_enabled).toBe(false);
    expect(gate[0]?.release_gate_approved).toBe(false);

    // Dual-approval CHECK (PlatAppr_no_self_approval) MUST block self-approval in PostgreSQL
    const testOwnerId = `plat_selfcheck_${Date.now()}`;
    await ownerPrisma.platformOwner.create({
      data: {
        id: testOwnerId,
        email: `${testOwnerId}@example.invalid`,
        displayName: "PG Check Probe",
        passwordHash: "scrypt$probe$never_used",
        role: "PLATFORM_OWNER",
      },
    });
    try {
      await expect(
        execAsAppPlatform(testOwnerId, (tx) =>
          tx.platformApprovalRequest.create({
            data: {
              id: `appr_self_${Date.now()}`,
              actionType: "RELEASE_LOCKDOWN",
              reason: "Self-approval rejection probe",
              status: "APPROVED",
              requesterPrincipalId: testOwnerId,
              approverPrincipalId: testOwnerId,
              expiresAt: new Date(Date.now() + 60 * 60 * 1000),
            },
          })
        )
      ).rejects.toThrow(/PlatAppr_no_self_approval|check constraint/i);

      // Lockdown CHECK (PlatLock_reason_when_active) MUST block active lockdown with blank reason
      await expect(
        execAsAppPlatform(testOwnerId, (tx) =>
          tx.platformGlobalLockdown.update({
            where: { id: 1 },
            data: { active: true, reason: "  " },
          })
        )
      ).rejects.toThrow(/PlatLock_reason_when_active|check constraint/i);
    } finally {
      await ownerPrisma.platformOwner.delete({ where: { id: testOwnerId } });
    }
  });
});
