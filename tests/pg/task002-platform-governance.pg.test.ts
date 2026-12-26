import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPlatformToken } from "@/lib/platform-security/auth";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const ownerPrisma = createTestPrismaClient();
const appUrl = process.env.PG_APP_TEST_DATABASE_URL;
const platformUrl = process.env.PG_PLATFORM_TEST_DATABASE_URL;
const readerUrl = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;

const appPrisma = appUrl ? createPgPrismaClient(appUrl) : null;
const platformPrisma = platformUrl ? createPgPrismaClient(platformUrl) : null;
const readerPrisma = readerUrl ? createPgPrismaClient(readerUrl) : null;

async function execAsRole<T>(
  role: "hims_app" | "hims_platform" | "hims_audit_reader",
  dedicated: ReturnType<typeof createPgPrismaClient> | null,
  gucs: { org?: string; fac?: string; plat?: string },
  fn: (tx: Parameters<Parameters<typeof ownerPrisma.$transaction>[0]>[0]) => Promise<T>
): Promise<T> {
  const runner = async (tx: Parameters<Parameters<typeof ownerPrisma.$transaction>[0]>[0]) => {
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${gucs.org ?? ""}, true),
        set_config('app.current_facility_id', ${gucs.fac ?? ""}, true),
        set_config('app.current_user_id', '', true),
        set_config('app.current_doctor_id', '', true),
        set_config('app.platform_principal_id', ${gucs.plat ?? ""}, true)
    `;
    return fn(tx);
  };
  if (dedicated) {
    return dedicated.$transaction(runner);
  }
  return ownerPrisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE "${role}"`);
    return runner(tx);
  });
}

async function expectDenied(promise: Promise<unknown>) {
  await expect(promise).rejects.toThrow(/42501|permission denied|must be owner|append-only|immutable/i);
}

afterAll(async () => {
  await Promise.all([
    ownerPrisma.$disconnect(),
    appPrisma ? appPrisma.$disconnect() : Promise.resolve(),
    platformPrisma ? platformPrisma.$disconnect() : Promise.resolve(),
    readerPrisma ? readerPrisma.$disconnect() : Promise.resolve(),
  ]);
});

describe("TASK 002.1 — Hardened Platform Owner Control Plane (Real PG 18, Separate DB Roles)", () => {
  it("enforces strict role isolation (hims_app != hims_platform != hims_audit_reader) and rejects fake principal IDs", async () => {
    // All 8 platform tables have ENABLE + FORCE RLS
    const rlsRows = await ownerPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT c.relname::text AS relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN (
          'PlatformOwner', 'PlatformMfaChallenge', 'PlatformSession',
          'PlatformFeaturePolicy', 'PlatformGlobalLockdown', 'PlatformApprovalRequest',
          'PlatformAuditChainState', 'PlatformAuditEvent'
        )
      ORDER BY c.relname
    `;
    expect(rlsRows).toHaveLength(8);
    for (const r of rlsRows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
    }

    // P1-1: Hospital `hims_app` MUST be denied direct access to ALL Platform* tables
    for (const tbl of ["PlatformOwner", "PlatformSession", "PlatformFeaturePolicy", "PlatformGlobalLockdown", "PlatformApprovalRequest", "PlatformAuditEvent", "PlatformMfaChallenge", "PlatformAuditChainState"]) {
      await expectDenied(
        execAsRole("hims_app", appPrisma, { org: "org_default", fac: "fac_default", plat: "fake_id" }, (tx) =>
          tx.$queryRawUnsafe(`SELECT count(*) FROM "${tbl}"`)
        )
      );
    }

    // Hospital `hims_app` CAN call read-only evaluate_platform_feature_gate
    const gate = await execAsRole("hims_app", appPrisma, { org: "org_default", fac: "fac_default" }, (tx) =>
      tx.$queryRaw<Array<{ feature_key: string; demo_enabled: boolean; prod_enabled: boolean }>>`
        SELECT feature_key, demo_enabled, prod_enabled FROM public.evaluate_platform_feature_gate('digital_nursing_emar')
      `
    );
    expect(gate).toHaveLength(1);
    expect(gate[0]?.demo_enabled).toBe(false);
    expect(gate[0]?.prod_enabled).toBe(false);

    // P1-1: `hims_platform` MUST be denied ALL hospital tables (zero patient-data backdoor at DB role level!)
    for (const htbl of ["Patient", "Consultation", "MentalHealthNote", "Bill", "User", "AuditLog"]) {
      await expectDenied(
        execAsRole("hims_platform", platformPrisma, { org: "org_default", fac: "fac_default" }, (tx) =>
          tx.$queryRawUnsafe(`SELECT count(*) FROM "${htbl}"`)
        )
      );
    }

    // `hims_platform` has ZERO direct access to RPC/trigger-only tables
    for (const ztbl of ["PlatformMfaChallenge", "PlatformAuditChainState"]) {
      await expectDenied(
        execAsRole("hims_platform", platformPrisma, {}, (tx) =>
          tx.$queryRawUnsafe(`SELECT count(*) FROM "${ztbl}"`)
        )
      );
    }

    // `hims_audit_reader` denied ALL Platform* tables
    await expectDenied(
      execAsRole("hims_audit_reader", readerPrisma, {}, (tx) =>
        tx.$queryRawUnsafe(`SELECT count(*) FROM "PlatformAuditEvent"`)
      )
    );

    // P1-1: Wildcard fake principal ID MUST see 0 rows even under `hims_platform`!
    const fakeView = await execAsRole("hims_platform", platformPrisma, { plat: "plat_fake_never_exists" }, (tx) =>
      tx.platformFeaturePolicy.findMany()
    );
    expect(fakeView).toHaveLength(0);
  });

  it("enforces MFA challenge caps, atomic recovery-code single-use, approval lifecycle, and unbroken concurrent audit chain", async () => {
    const suffix = randomBytes(4).toString("hex");
    const ownerId = `plat_ow_${suffix}`;
    const approverId = `plat_ap_${suffix}`;
    const recHash1 = hashPlatformToken(`rc1_${suffix}`);
    const recHash2 = hashPlatformToken(`rc2_${suffix}`);

    await ownerPrisma.platformOwner.createMany({
      data: [
        {
          id: ownerId,
          email: `${ownerId}@example.invalid`,
          displayName: "PG Owner",
          passwordHash: "scrypt$probe$never_used",
          role: "PLATFORM_OWNER",
          mfaEnrolledAt: new Date(),
          totpSecretEnc: "v2:dummy",
          recoveryCodesJson: [
            { hash: recHash1, usedAt: null },
            { hash: recHash2, usedAt: null },
          ],
        },
        {
          id: approverId,
          email: `${approverId}@example.invalid`,
          displayName: "PG Approver",
          passwordHash: "scrypt$probe$never_used",
          role: "PLATFORM_SECURITY_APPROVER",
          mfaEnrolledAt: new Date(),
          totpSecretEnc: "v2:dummy",
        },
      ],
    });

    try {
      // Real ACTIVE PlatformOwner sees all 17 deny-by-default policies
      const policies = await execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
        tx.platformFeaturePolicy.findMany()
      );
      expect(policies).toHaveLength(17);
      expect(policies.every((p) => !p.demoEnabled && !p.pilotEnabled && !p.prodEnabled)).toBe(true);

      // P1-2 & P1-4: Concurrent recovery-code replay -> strictly ONE succeeds!
      const chalHashA = hashPlatformToken(`chal_a_${suffix}`);
      const chalHashB = hashPlatformToken(`chal_b_${suffix}`);
      const exp = new Date(Date.now() + 300_000);
      await execAsRole("hims_platform", platformPrisma, {}, async (tx) => {
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_a_${suffix}`}, ${chalHashA}, ${ownerId}, 'LOGIN', ${exp}::timestamp)`;
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_b_${suffix}`}, ${chalHashB}, ${ownerId}, 'LOGIN', ${exp}::timestamp)`;
      });
      const recRace = await runWithBarrier([
        () =>
          execAsRole("hims_platform", platformPrisma, {}, (tx) =>
            tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_mfa_challenge_recovery(${chalHashA}, ${recHash1})`
          ),
        () =>
          execAsRole("hims_platform", platformPrisma, {}, (tx) =>
            tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_mfa_challenge_recovery(${chalHashB}, ${recHash1})`
          ),
      ]);
      const recWins = recRace.filter(
        (r) => r.status === "fulfilled" && r.value[0]?.ok === true
      );
      expect(recWins).toHaveLength(1);

      // P1-2: Challenge attempt cap strictly stops at maxAttempts=5
      const chalCapHash = hashPlatformToken(`chal_cap_${suffix}`);
      await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
        tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_c_${suffix}`}, ${chalCapHash}, ${ownerId}, 'LOGIN', ${exp}::timestamp)`
      );
      const statuses: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        const rows = await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
          tx.$queryRaw<Array<{ status: string }>>`SELECT status FROM public.reserve_platform_mfa_challenge_attempt(${chalCapHash})`
        );
        statuses.push(rows[0]?.status ?? "NONE");
      }
      expect(statuses.slice(0, 5)).toEqual(["OK", "OK", "OK", "OK", "OK"]);
      expect(statuses[5]).toBe("EXHAUSTED");

      // P1-5: Concurrent PlatformAuditEvent inserts produce strictly unbroken SHA-256 chain (zero forks!)
      await runWithBarrier(
        Array.from({ length: 6 }, (_, i) => () =>
          execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
            tx.platformAuditEvent.create({
              data: {
                id: `pa_conc_${suffix}_${i}`,
                principalId: ownerId,
                action: `CONC_AUDIT_${i}`,
                targetType: "PlatformFeaturePolicy",
                targetId: "digital_nursing_emar",
                outcome: "ALLOWED",
                detailsJson: { idx: i },
                prevHash: "0".repeat(64),
                recordHash: "0".repeat(64),
              },
            })
          )
        )
      );
      const chain = await ownerPrisma.platformAuditEvent.findMany({
        orderBy: { seq: "asc" },
        select: { seq: true, prevHash: true, recordHash: true },
      });
      expect(chain.length).toBeGreaterThanOrEqual(6);
      for (let i = 1; i < chain.length; i += 1) {
        expect(chain[i].seq).toBe(chain[i - 1].seq + BigInt(1));
        expect(chain[i].prevHash).toBe(chain[i - 1].recordHash);
      }

      // P1-6: Self-approval blocked by DB CHECK + decided lifecycle CHECK
      await expect(
        execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
          tx.platformApprovalRequest.create({
            data: {
              id: `appr_self_${suffix}`,
              actionType: "RELEASE_GLOBAL_LOCKDOWN",
              reason: "Self-approval probe",
              status: "APPROVED",
              requesterPrincipalId: ownerId,
              approverPrincipalId: ownerId,
              decidedAt: new Date(),
              decisionNote: "Denied by DB",
              expiresAt: new Date(Date.now() + 3_600_000),
            },
          })
        )
      ).rejects.toThrow(/PlatAppr_no_self_approval|check constraint/i);

      // P1-6 / P2-4: Pilot enable without releaseGateApproved blocked by DB CHECK
      await expect(
        execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
          tx.platformFeaturePolicy.update({
            where: { featureKey: "digital_nursing_emar" },
            data: { pilotEnabled: true },
          })
        )
      ).rejects.toThrow(/PlatFeat_pilot_requires_clear_kill|check constraint/i);

      // Append-only PlatformAuditEvent UPDATE/DELETE denied under hims_platform
      await expectDenied(
        execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
          tx.$executeRawUnsafe(`UPDATE "PlatformAuditEvent" SET "reason" = 'tamper'`)
        )
      );
      await expectDenied(
        execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
          tx.$executeRawUnsafe(`DELETE FROM "PlatformAuditEvent"`)
        )
      );

      // Verify PlatformOwner counter reset after expired lockout (P2-9)
      await ownerPrisma.platformOwner.update({
        where: { id: ownerId },
        data: { failedLoginCount: 5, lockedUntil: new Date(Date.now() - 60_000) },
      });
      const [failReset] = await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
        tx.$queryRaw<Array<{ failed_count: number; became_locked: boolean }>>`
          SELECT failed_count, became_locked FROM public.record_platform_owner_auth_failure(${ownerId}, 5, 15)
        `
      );
      expect(failReset?.failed_count).toBe(1);
      expect(failReset?.became_locked).toBe(false);

      // P1-3: read_platform_session_by_hash MUST return 0 rows while lockedUntil > now()
      const sessHash = hashPlatformToken(`sess_lock_${suffix}`);
      await ownerPrisma.platformSession.create({
        data: {
          id: `ps_lock_${suffix}`,
          principalId: ownerId,
          tokenHash: sessHash,
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
      await ownerPrisma.platformOwner.update({
        where: { id: ownerId },
        data: { lockedUntil: new Date(Date.now() + 600_000) },
      });
      const lockedSess = await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
        tx.$queryRaw<Array<{ session_id: string }>>`
          SELECT session_id FROM public.read_platform_session_by_hash(${sessHash})
        `
      );
      expect(lockedSess).toHaveLength(0);
      await ownerPrisma.platformOwner.update({
        where: { id: ownerId },
        data: { lockedUntil: null, failedLoginCount: 0 },
      });

      // P1-6: trg_platform_approval_lifecycle blocks PENDING -> EXECUTED and createdAt tampering
      const apprId = `appr_life_${suffix}`;
      await execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
        tx.platformApprovalRequest.create({
          data: {
            id: apprId,
            actionType: "RELEASE_GLOBAL_LOCKDOWN",
            reason: "Lifecycle trigger test",
            status: "PENDING",
            requesterPrincipalId: ownerId,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        })
      );
      await expect(
        execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
          tx.platformApprovalRequest.update({
            where: { id: apprId },
            data: { status: "EXECUTED", executedAt: new Date(), decidedAt: new Date(), approverPrincipalId: approverId, decisionNote: "Bypass probe" },
          })
        )
      ).rejects.toThrow(/Invalid PlatformApprovalRequest status transition/i);
      await expect(
        execAsRole("hims_platform", platformPrisma, { plat: ownerId }, (tx) =>
          tx.$executeRaw`UPDATE "PlatformApprovalRequest" SET "createdAt" = ${new Date(Date.now() + 86_400_000)} WHERE "id" = ${apprId}`
        )
      ).rejects.toThrow(/immutable fields cannot be modified/i);

      // P1-5: record_platform_anonymous_audit works via $executeRaw (void RPC) & seals unbroken chain
      await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
        tx.$executeRaw`SELECT public.record_platform_anonymous_audit(${`pa_anon_${suffix}`}, 'ANON_PROBE', 'PlatformOwner', ${ownerId}, 'DENIED'::"PlatformAuditOutcome", 'Void RPC check', '{"ok":true}'::jsonb)`
      );
      const anonRow = await ownerPrisma.platformAuditEvent.findUnique({ where: { id: `pa_anon_${suffix}` } });
      expect(anonRow?.recordHash).toMatch(/^[a-f0-9]{64}$/);
      expect(anonRow?.recordHash).not.toBe("0".repeat(64));

      // Recompute SHA-256 digest of anonymous audit row via PostgreSQL canonicalize_jsonb()
      const [recomputed] = await ownerPrisma.$queryRaw<Array<{ matches: boolean }>>`
        SELECT (
          encode(
            pg_catalog.sha256(
              convert_to(
                format(
                  'HOS-PLATFORM-AUDIT-v1|%s|%s|%s',
                  "seq",
                  public.canonicalize_jsonb(
                    jsonb_build_object(
                      'action', "action",
                      'createdAt', to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                      'detailsJson', "detailsJson",
                      'id', "id",
                      'outcome', "outcome"::text,
                      'principalId', "principalId",
                      'reason', "reason",
                      'targetId', "targetId",
                      'targetType', "targetType"
                    )
                  ),
                  "prevHash"
                ),
                'UTF8'
              )
            ),
            'hex'
          ) = "recordHash"
        ) AS matches
        FROM public."PlatformAuditEvent"
        WHERE "id" = ${`pa_anon_${suffix}`}
      `;
      expect(recomputed?.matches).toBe(true);

      // P1-1: Approver RLS blocks direct UPDATE on PlatformFeaturePolicy, PlatformGlobalLockdown & PlatformOwner
      await expect(
        execAsRole("hims_platform", platformPrisma, { plat: approverId }, (tx) =>
          tx.platformFeaturePolicy.update({
            where: { featureKey: "digital_nursing_emar" },
            data: { devEnabled: true },
          })
        )
      ).rejects.toThrow();
      await expect(
        execAsRole("hims_platform", platformPrisma, { plat: approverId }, (tx) =>
          tx.platformGlobalLockdown.update({
            where: { id: 1 },
            data: { active: true, reason: "Approver RLS probe" },
          })
        )
      ).rejects.toThrow();
      await expect(
        execAsRole("hims_platform", platformPrisma, { plat: approverId }, (tx) =>
          tx.platformOwner.update({
            where: { id: approverId },
            data: { role: "PLATFORM_OWNER" },
          })
        )
      ).rejects.toThrow();

      // P1-1: Cross-principal PlatformSession isolation (approver sees 0 rows of owner's session)
      const approverSessView = await execAsRole("hims_platform", platformPrisma, { plat: approverId }, (tx) =>
        tx.platformSession.findMany({ where: { id: `ps_lock_${suffix}` } })
      );
      expect(approverSessView).toHaveLength(0);

      // P1-4: Concurrent TOTP replay race -> strictly ONE succeeds!
      const totpA = hashPlatformToken(`totp_a_${suffix}`);
      const totpB = hashPlatformToken(`totp_b_${suffix}`);
      await execAsRole("hims_platform", platformPrisma, {}, async (tx) => {
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_ta_${suffix}`}, ${totpA}, ${ownerId}, 'LOGIN', ${exp}::timestamp)`;
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_tb_${suffix}`}, ${totpB}, ${ownerId}, 'LOGIN', ${exp}::timestamp)`;
      });
      const totpRace = await runWithBarrier([
        () =>
          execAsRole("hims_platform", platformPrisma, {}, (tx) =>
            tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_mfa_challenge_totp(${totpA}, ${59999999n}::bigint)`
          ),
        () =>
          execAsRole("hims_platform", platformPrisma, {}, (tx) =>
            tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_mfa_challenge_totp(${totpB}, ${59999999n}::bigint)`
          ),
      ]);
      expect(totpRace.filter((r) => r.status === "fulfilled" && r.value[0]?.ok === true)).toHaveLength(1);

      // Passkey replay, signCount=0 downgrade & concurrent signCount race
      await ownerPrisma.platformOwner.update({
        where: { id: ownerId },
        data: {
          passkeyCredentialJson: [{ credentialId: `cred_${suffix}`, signCount: 10, label: "Probe Key" }],
        },
      });
      const pk0 = hashPlatformToken(`pk_0_${suffix}`);
      const pkA = hashPlatformToken(`pk_a_${suffix}`);
      const pkB = hashPlatformToken(`pk_b_${suffix}`);
      const pkWrong = hashPlatformToken(`pk_w_${suffix}`);
      await execAsRole("hims_platform", platformPrisma, {}, async (tx) => {
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_p0_${suffix}`}, ${pk0}, ${ownerId}, 'PASSKEY_LOGIN', ${exp}::timestamp)`;
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_pa_${suffix}`}, ${pkA}, ${ownerId}, 'PASSKEY_LOGIN', ${exp}::timestamp)`;
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_pb_${suffix}`}, ${pkB}, ${ownerId}, 'PASSKEY_LOGIN', ${exp}::timestamp)`;
        await tx.$executeRaw`SELECT public.create_platform_mfa_challenge(${`pmc_pw_${suffix}`}, ${pkWrong}, ${ownerId}, 'PASSKEY_LOGIN', ${exp}::timestamp)`;
      });
      // Direct PG test of reserve_platform_passkey_challenge + uint32/bigint signCount (> 2^31)
      const [reservedPk] = await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
        tx.$queryRaw<Array<{ status: string }>>`SELECT status FROM public.reserve_platform_passkey_challenge(${pkA})`
      );
      expect(reservedPk?.status).toBe("OK");
      const [zeroDowngrade] = await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
        tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_passkey_login(${pk0}, ${`cred_${suffix}`}, ${0n}::bigint)`
      );
      expect(zeroDowngrade?.ok).toBe(false);
      const [wrongOwnerCred] = await execAsRole("hims_platform", platformPrisma, {}, (tx) =>
        tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_passkey_login(${pkWrong}, 'cred_foreign_attacker', ${11n}::bigint)`
      );
      expect(wrongOwnerCred?.ok).toBe(false);
      const pkRace = await runWithBarrier([
        () =>
          execAsRole("hims_platform", platformPrisma, {}, (tx) =>
            tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_passkey_login(${pkA}, ${`cred_${suffix}`}, ${3_000_000_000n}::bigint)`
          ),
        () =>
          execAsRole("hims_platform", platformPrisma, {}, (tx) =>
            tx.$queryRaw<Array<{ ok: boolean }>>`SELECT ok FROM public.consume_platform_passkey_login(${pkB}, ${`cred_${suffix}`}, ${3_000_000_000n}::bigint)`
          ),
      ]);
      expect(pkRace.filter((r) => r.status === "fulfilled" && r.value[0]?.ok === true)).toHaveLength(1);

      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.platformAuditEvent.deleteMany({ where: { id: `pa_anon_${suffix}` } });
      });
    } finally {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.platformAuditEvent.deleteMany({ where: { principalId: ownerId } });
        await tx.platformMfaChallenge.deleteMany({ where: { principalId: { in: [ownerId, approverId] } } });
        await tx.platformSession.deleteMany({ where: { principalId: { in: [ownerId, approverId] } } });
        await tx.platformApprovalRequest.deleteMany({ where: { requesterPrincipalId: { in: [ownerId, approverId] } } });
        await tx.platformOwner.deleteMany({ where: { id: { in: [ownerId, approverId] } } });
      });
    }
  });
});
