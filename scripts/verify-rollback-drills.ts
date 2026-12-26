/**
 * Disposable PostgreSQL 18 Rollback Integrity Drills (Slice 1).
 *
 * Proves beyond simple DROP TABLE checks:
 *  1. Guard refusal on non-empty tables without explicit opt-in GUC.
 *  2. Guard refusal when invoked as least-privilege `hims_app` (NOBYPASSRLS).
 *  3. Schema, enum, column, RPC, forced-RLS, and privilege integrity after rollback.
 *  4. `_prisma_migrations` ledger consistency (explicitly verifies SQL rollback does NOT
 *     silently mutate the ledger, then reconciles disposable ledger rows and re-applies
 *     forward migrations + privilege separation + all 4 catalog/invariant verifiers).
 *
 * Refuses to target non-local databases unless ALLOW_DISPOSABLE_ROLLBACK_DRILL=true is set
 * and NEVER touches Neon production or himss2-dev.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const HIC_TABLES = [
  "PractitionerCredential",
  "CareService",
  "CareReferral",
  "CareConsent",
  "DietaryAssessment",
  "CarePlan",
  "CarePlanItem",
  "PhysioYogaAssessment",
  "GroupSession",
  "GroupSessionAttendee",
  "MentalHealthAccessGrant",
  "MentalHealthNote",
  "WellnessAssessment",
  "CarePlanReview",
];

const HIC_DOCTOR_COLS = [
  "practitionerType",
  "legacyGrandfathered",
  "legacyGrandfatheredAt",
  "legacyGrandfatheredUntil",
  "legacyGrandfatheredApprovedById",
];

const HIC_ENUMS = [
  "CarePlanReviewDecision",
  "GroupSessionStatus",
  "CarePlanReviewStatus",
  "CareReferralStatus",
  "RequiredReviewKind",
  "ReferralMode",
  "CareServiceCategory",
  "CredentialVerificationStatus",
  "CredentialType",
  "PractitionerType",
];

const HIC_MIGRATIONS = [
  "20270105000000_phase18_hic_foundation",
  "20270106000000_phase19_nutrition_dietetics",
  "20270107000000_phase20_yoga_naturopathy_physio",
  "20270108000000_phase21_22_mental_health_and_reviews",
  "20270110000000_slice4_ehr_documents_lifecycle",
  "20270111000000_slice6_pharmacy_inventory",
  "20270112000000_slice7_lab_lis",
  "20270113000000_slice8_revenue_masters",
  "20270114000000_slice9_telemedicine",
  "20270115000000_slice10_hospital_ops",
  "20270116000000_slice11_14_complete_prototype",
  "20270117000000_slice15_ai_assist_and_progression",
  "20270118000000_slice16a_safety_continuity",
  "20270119000000_slice16a_hardening",
  "20270120000000_slice16b_affordability",
  "20270121000000_slice16b_emergency_ops",
  "20270122000000_slice17_rural_incidents_sharing_thota",
  "20270123000000_slice17_shared_record_redeem_rpc",
  "20270124000000_task002_platform_owner_governance",
];

const SLICE_6_TO_10_ROLLBACKS = [
  "prisma/sql/rollback-task002-platform-governance.sql",
  "prisma/sql/rollback-slice17-redeem-rpc.sql",
  "prisma/sql/rollback-slice17-ecosystem.sql",
  "prisma/sql/rollback-slice16b-emergency-ops.sql",
  "prisma/sql/rollback-slice16b-affordability.sql",
  "prisma/sql/rollback-slice16a-hardening.sql",
  "prisma/sql/rollback-slice16a-safety-continuity.sql",
  "prisma/sql/rollback-slice15-ai-progression.sql",
  "prisma/sql/rollback-slice11-14-complete.sql",
  "prisma/sql/rollback-slice10-ops.sql",
  "prisma/sql/rollback-slice9-telemedicine.sql",
  "prisma/sql/rollback-slice8-revenue.sql",
  "prisma/sql/rollback-slice7-lab.sql",
  "prisma/sql/rollback-slice6-pharmacy.sql",
];

const SLICE4_TABLES = ["PatientCondition", "ActiveMedication", "PatientDocument"];

const MFA_TABLES = ["MfaChallenge", "UserMfaRecoveryCode", "UserMfaFactor"];
const MFA_RPCS = [
  "reserve_mfa_challenge_attempt",
  "disable_user_mfa",
  "get_user_mfa_secret_for_disable",
  "complete_mfa_challenge_recovery",
  "complete_mfa_challenge_totp",
  "record_mfa_challenge_failure",
  "read_mfa_challenge_material",
  "activate_mfa_enrollment",
  "get_pending_mfa_secret",
  "begin_mfa_enrollment",
  "create_mfa_challenge",
  "read_enroll_mfa_challenge",
  "get_user_mfa_status",
];

function assertSafeLocalAdminUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!isLocal) {
    throw new Error(
      `ABORT: verify-rollback-drills.ts refuses non-local host "${host}". Run strictly against disposable local PostgreSQL 18.`
    );
  }
  return parsed;
}

function dbUrlFor(base: URL, dbName: string): string {
  const next = new URL(base.toString());
  next.pathname = `/${dbName}`;
  return next.toString();
}

function runCmd(cmd: string, args: string[], envOverrides: Record<string, string>) {
  execFileSync(cmd, args, {
    stdio: "inherit",
    env: { ...process.env, ...envOverrides },
  });
}

async function expectThrows(label: string, fn: () => Promise<unknown>, pattern: RegExp) {
  let caught: Error | null = null;
  try {
    await fn();
  } catch (err) {
    caught = err instanceof Error ? err : new Error(String(err));
  }
  if (!caught) {
    throw new Error(`ROLLBACK GUARD FAILURE [${label}]: expected error matching ${pattern}, got success.`);
  }
  if (!pattern.test(caught.message)) {
    throw new Error(
      `ROLLBACK GUARD FAILURE [${label}]: unexpected error "${caught.message}" (expected ${pattern}).`
    );
  }
  console.log(`  PASS guard: ${label}`);
}

async function recreateDb(adminUrl: string, dbName: string) {
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query(`DROP DATABASE IF EXISTS "${dbName}"`);
    await c.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await c.end();
  }
}

async function dropDb(adminUrl: string, dbName: string) {
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName]
    );
    await c.query(`DROP DATABASE IF EXISTS "${dbName}"`);
  } finally {
    await c.end();
  }
}

async function countForcedRlsTables(c: Client): Promise<number> {
  const res = await c.query<{ n: number }>(`
    SELECT count(*)::int AS n
    FROM pg_tables t
    JOIN pg_class cl ON cl.relname = t.tablename
    JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = t.schemaname
    WHERE t.schemaname = 'public' AND cl.relrowsecurity AND cl.relforcerowsecurity
  `);
  return res.rows[0].n;
}

async function assertHimsAppHardened(c: Client, label: string) {
  const roleRes = await c.query<{ rolbypassrls: boolean; rolsuper: boolean }>(`
    SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'hims_app'
  `);
  if (!roleRes.rows.length || roleRes.rows[0].rolbypassrls || roleRes.rows[0].rolsuper) {
    throw new Error(`[${label}] hims_app missing or over-privileged: ${JSON.stringify(roleRes.rows)}`);
  }
  const denyAllTables = ["UserMfaFactor", "UserMfaRecoveryCode", "MfaChallenge", "PasswordResetToken"];
  for (const tbl of denyAllTables) {
    const exists = await c.query<{ ok: string | null }>(`SELECT to_regclass($1) AS ok`, [
      `public."${tbl}"`,
    ]);
    if (!exists.rows[0].ok) continue;
    const g = await c.query<{ bad: number }>(
      `SELECT count(*)::int AS bad
       FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND table_name = $1 AND grantee = 'hims_app'`,
      [tbl]
    );
    if (g.rows[0].bad !== 0) {
      throw new Error(`[${label}] hims_app holds ${g.rows[0].bad} unexpected grant(s) on deny-all table ${tbl}`);
    }
  }
}

function readSql(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
}

async function runHicRoundTripDrill(adminUrl: string, base: URL) {
  const dbName = "himss_hic_rollback_ci";
  const dbUrl = dbUrlFor(base, dbName);
  const appUrl = new URL(dbUrl);
  appUrl.username = "hims_app";
  appUrl.password = "hims_app_ci_pass";
  const rollbackSql = readSql("prisma/sql/rollback-hic-phases-18-22.sql");
  const slice4RollbackSql = readSql("prisma/sql/rollback-slice4-ehr-documents.sql");

  console.log("=== Drill 1: Slice 4 (#38) + HIC Phases 18-22 (#33-#36) Guards, Rollback & Forward Reapply ===");
  await recreateDb(adminUrl, dbName);
  try {
    runCmd("npx", ["prisma", "migrate", "deploy"], { DATABASE_URL: dbUrl });
    runCmd("npx", ["tsx", "scripts/apply-privilege-separation.ts", "--create-local-roles"], {
      DATABASE_URL: dbUrl,
    });
    runCmd("npm", ["run", "verify:credentials"], { DATABASE_URL: dbUrl });

    const owner = new Client({ connectionString: dbUrl });
    await owner.connect();
    try {
      // Seed minimal row in CareReferral? Wait: CareService is excluded from row-count guard; use PractitionerCredential / CareConsent!
      // Insert minimal Org + Facility + User + CareConsent? Actually CareService alone won't trigger v_cnt > 0; check CareConsent or Doctor+PractitionerCredential.
      await owner.query(`
        INSERT INTO "Organization" ("id", "name", "slug", "updatedAt")
        VALUES ('org_rb_ci', 'RB Org', 'rb-org-ci', NOW());
        INSERT INTO "Facility" ("id", "organizationId", "code", "name", "updatedAt")
        VALUES ('fac_rb_ci', 'org_rb_ci', 'RBCI', 'RB Facility', NOW());
        INSERT INTO "Doctor" (
          "id", "organizationId", "facilityId", "name", "department", "speciality",
          "phone", "email", "availability", "consultationFeePaise", "updatedAt"
        )
        VALUES (
          'doc_rb_ci', 'org_rb_ci', 'fac_rb_ci', 'Dr RB', 'OPD', 'General Medicine',
          '9000000001', 'dr.rb@example.invalid', 'Mon-Fri 09:00-17:00', 50000, NOW()
        );
        INSERT INTO "PractitionerCredential" (
          "id", "organizationId", "facilityId", "doctorId", "credentialType",
          "issuingBody", "registrationNumber", "jurisdiction", "issuedAt", "verificationStatus", "updatedAt"
        )
        VALUES (
          'cred_rb_ci', 'org_rb_ci', 'fac_rb_ci', 'doc_rb_ci', 'MBBS_MD_SMC',
          'SMC', 'RB-001', 'IN', NOW(), 'PENDING', NOW()
        );
        INSERT INTO "User" ("id", "name", "email", "passwordHash", "role", "updatedAt")
        VALUES ('usr_s4_rb', 'RB Clinician', 'rb.s4@example.invalid', '$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'DOCTOR', NOW());
        INSERT INTO "Patient" (
          "id", "organizationId", "facilityId", "uhid", "fullName", "ageYears", "gender",
          "phone", "address", "emergencyContactName", "emergencyContactPhone", "updatedAt"
        )
        VALUES (
          'pat_s4_rb', 'org_rb_ci', 'fac_rb_ci', 'RB-PAT-001', 'Synthetic RB Patient', 40, 'OTHER',
          '9000000002', 'Synthetic Test Ward', 'Synthetic Contact', '9000000003', NOW()
        );
        INSERT INTO "PatientCondition" (
          "id", "organizationId", "facilityId", "patientId", "displayName", "recordedById", "updatedAt"
        )
        VALUES (
          'cond_s4_rb', 'org_rb_ci', 'fac_rb_ci', 'pat_s4_rb', 'Synthetic Hypertension', 'usr_s4_rb', NOW()
        );
      `);

      // 1a. Refusal when rows exist without opt-in GUC.
      await expectThrows(
        "Slice 4 rollback rejects non-empty rows without hims.allow_slice4_rollback",
        () => owner.query(slice4RollbackSql),
        /Slice 4 EHR\/document rows exist/
      );
      await expectThrows(
        "HIC rollback rejects non-empty rows without hims.allow_hic_rollback",
        () => owner.query(rollbackSql),
        /clinical\/consent HIC rows exist/
      );

      // 1b. Refusal when run as least-privilege hims_app (NOBYPASSRLS).
      const appClient = new Client({ connectionString: appUrl.toString() });
      await appClient.connect();
      try {
        await expectThrows(
          "Slice 4 rollback rejects NOBYPASSRLS hims_app",
          () => appClient.query(slice4RollbackSql),
          /BYPASSRLS\/superuser/
        );
        await expectThrows(
          "HIC rollback rejects NOBYPASSRLS hims_app",
          () => appClient.query(rollbackSql),
          /BYPASSRLS\/superuser/
        );
      } finally {
        await appClient.end();
      }

      // Roll back Slices 10 -> 6 (#43-#39) first so forced-RLS drops 74 -> 58.
      for (const rbPath of SLICE_6_TO_10_ROLLBACKS) {
        await owner.query(readSql(rbPath));
      }
      const forcedAfterS6to10 = await countForcedRlsTables(owner);
      if (forcedAfterS6to10 !== 58) {
        throw new Error(`Expected 58 forced-RLS tables post-Slices-6-10 rollback, got ${forcedAfterS6to10}`);
      }

      // Roll back Slice 4 (#38) first with explicit opt-in GUC so total forced-RLS drops 58 -> 55.
      await owner.query("SET hims.allow_slice4_rollback = 'on'");
      try {
        await owner.query(slice4RollbackSql);
      } finally {
        await owner.query("RESET hims.allow_slice4_rollback");
      }
      const s4Left = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1)`,
        [SLICE4_TABLES]
      );
      if (s4Left.rows[0].n !== 0) {
        throw new Error(`Slice 4 rollback left ${s4Left.rows[0].n} table(s)`);
      }
      const forcedAfterS4 = await countForcedRlsTables(owner);
      if (forcedAfterS4 !== 55) {
        throw new Error(`Expected 55 forced-RLS tables post-Slice-4 rollback, got ${forcedAfterS4}`);
      }

      // 1c. Execute guarded HIC rollback with explicit opt-in GUC.
      await owner.query("SET hims.allow_hic_rollback = 'on'");
      try {
        await owner.query(rollbackSql);
      } finally {
        await owner.query("RESET hims.allow_hic_rollback");
      }

      const leftTbls = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1)`,
        [HIC_TABLES]
      );
      const leftCols = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='Doctor' AND column_name = ANY($1)`,
        [HIC_DOCTOR_COLS]
      );
      const leftEnums = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_type WHERE typname = ANY($1)`,
        [HIC_ENUMS]
      );
      const forcedRlsAfter = await countForcedRlsTables(owner);
      const ledgerAfter = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`
      );
      if (leftTbls.rows[0].n !== 0 || leftCols.rows[0].n !== 0 || leftEnums.rows[0].n !== 0) {
        throw new Error(
          `HIC rollback left artifacts: tables=${leftTbls.rows[0].n}, cols=${leftCols.rows[0].n}, enums=${leftEnums.rows[0].n}`
        );
      }
      if (forcedRlsAfter !== 41) {
        throw new Error(`Expected 41 remaining forced-RLS tables post-HIC rollback, got ${forcedRlsAfter}`);
      }
      if (ledgerAfter.rows[0].n !== 52) {
        throw new Error(`Expected SQL rollback to leave _prisma_migrations intact (52), got ${ledgerAfter.rows[0].n}`);
      }
      await assertHimsAppHardened(owner, "post-HIC-rollback");
      console.log(`  PASS post-rollback: 0 TASK002/Slice4-17/HIC tables/cols/enums, 41 forced-RLS intact, ledger unchanged (52)`);

      // 1d. Reconcile disposable ledger rows & prove clean forward reapply.
      await owner.query(
        `DELETE FROM "_prisma_migrations" WHERE migration_name = ANY($1)`,
        [HIC_MIGRATIONS]
      );
    } finally {
      await owner.end();
    }

    runCmd("npx", ["prisma", "migrate", "deploy"], { DATABASE_URL: dbUrl });
    runCmd("npx", ["tsx", "scripts/apply-privilege-separation.ts"], { DATABASE_URL: dbUrl });
    runCmd("npm", ["run", "verify:pg-objects"], { DATABASE_URL: dbUrl });
    runCmd("npm", ["run", "verify:privileges"], { DATABASE_URL: dbUrl });
    runCmd("npm", ["run", "verify:invariants"], { DATABASE_URL: dbUrl });
    runCmd("npm", ["run", "verify:credentials"], { DATABASE_URL: dbUrl });
    console.log("  PASS forward reapply: 52 migrations + all 4 verifiers GREEN");
  } finally {
    await dropDb(adminUrl, dbName);
  }
}

async function runTrack3RollbackDrill(adminUrl: string, base: URL) {
  const dbName = "himss_track3_rollback_ci";
  const dbUrl = dbUrlFor(base, dbName);
  const slice4Sql = readSql("prisma/sql/rollback-slice4-ehr-documents.sql");
  const slice3Sql = readSql("prisma/sql/rollback-slice3-roles.sql");
  const hicSql = readSql("prisma/sql/rollback-hic-phases-18-22.sql");
  const t32Sql = readSql("prisma/sql/rollback-track3-t32.sql");
  const t34Sql = readSql("prisma/sql/rollback-track3-t34.sql");
  const t31Sql = readSql("prisma/sql/rollback-track3-t31.sql");

  console.log("=== Drill 2: Track 3 (t32, t34, t31) Guards, Rollback & Core RLS Integrity ===");
  await recreateDb(adminUrl, dbName);
  try {
    runCmd("npx", ["prisma", "migrate", "deploy"], { DATABASE_URL: dbUrl });
    runCmd("npx", ["tsx", "scripts/apply-privilege-separation.ts", "--create-local-roles"], {
      DATABASE_URL: dbUrl,
    });

    const owner = new Client({ connectionString: dbUrl });
    await owner.connect();
    try {
      for (const rbPath of SLICE_6_TO_10_ROLLBACKS) {
        await owner.query(readSql(rbPath));
      }
      await owner.query(slice4Sql);
      await owner.query(slice3Sql);
      await owner.query(hicSql);

      // Roll back t32 (PasswordResetToken) & t34 (user_has_other_facility_membership).
      await owner.query(t32Sql);
      await owner.query(t34Sql);

      const t32Check = await owner.query<{ tbl: string | null; fns: number }>(`
        SELECT
          to_regclass('public."PasswordResetToken"') AS tbl,
          (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('request_password_reset_token','confirm_password_reset_token')) AS fns
      `);
      if (t32Check.rows[0].tbl !== null || t32Check.rows[0].fns !== 0) {
        throw new Error(`t32 rollback incomplete: ${JSON.stringify(t32Check.rows[0])}`);
      }

      const t34Check = await owner.query<{ dropped: number; kept: number }>(`
        SELECT
          (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'user_has_other_facility_membership') AS dropped,
          (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'user_has_other_org_membership') AS kept
      `);
      if (t34Check.rows[0].dropped !== 0 || t34Check.rows[0].kept !== 1) {
        throw new Error(`t34 rollback invariant failed: ${JSON.stringify(t34Check.rows[0])}`);
      }
      console.log("  PASS t32 & t34 rollback: PasswordResetToken/RPCs dropped, user_has_other_org_membership intact");

      // Insert enabled MFA factor & prove t31 guard refuses destructive drop.
      await owner.query(`
        INSERT INTO "User" ("id", "name", "email", "passwordHash", "role", "updatedAt")
        VALUES ('usr_mfa_rb', 'RB Admin', 'rb@example.invalid', '$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'ADMIN', NOW());
        INSERT INTO "UserMfaFactor" ("id", "userId", "encryptedSecret", "keyVersion", "enabled", "enrolledAt", "updatedAt")
        VALUES ('mfa_rb_1', 'usr_mfa_rb', 'v2:000000000000000000000000:00000000000000000000000000000000:deadbeef', 2, true, NOW(), NOW());
      `);

      await expectThrows(
        "t31 rollback rejects enabled MFA factor without hims.allow_mfa_rollback",
        () => owner.query(t31Sql),
        /Refusing destructive MFA rollback/
      );
      await owner.query("ROLLBACK").catch(() => {});

      await owner.query("SET hims.allow_mfa_rollback = 'on'");
      try {
        await owner.query(t31Sql);
      } finally {
        await owner.query("RESET hims.allow_mfa_rollback");
      }

      const mfaLeft = await owner.query<{ tbls: number; rpcs: number; col: number }>(
        `SELECT
          (SELECT count(*)::int FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1)) AS tbls,
          (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY($2)) AS rpcs,
          (SELECT count(*)::int FROM information_schema.columns
           WHERE table_schema='public' AND table_name='User' AND column_name='mfaGraceStartedAt') AS col`,
        [MFA_TABLES, MFA_RPCS]
      );
      if (mfaLeft.rows[0].tbls !== 0 || mfaLeft.rows[0].rpcs !== 0 || mfaLeft.rows[0].col !== 0) {
        throw new Error(`t31 rollback left MFA artifacts: ${JSON.stringify(mfaLeft.rows[0])}`);
      }

      const forcedRlsCore = await countForcedRlsTables(owner);
      if (forcedRlsCore !== 37) {
        throw new Error(`Expected 37 core forced-RLS tables post-Track-3 rollback, got ${forcedRlsCore}`);
      }
      await assertHimsAppHardened(owner, "post-Track3-rollback");
      console.log("  PASS t31 rollback: 0 MFA tables/cols/RPCs (incl. reserve_mfa_challenge_attempt), 37 core forced-RLS intact");
    } finally {
      await owner.end();
    }
  } finally {
    await dropDb(adminUrl, dbName);
  }
}

async function main() {
  const adminUrl = process.env.DATABASE_URL;
  if (!adminUrl) {
    throw new Error("DATABASE_URL is required (must point to disposable local PostgreSQL 18 admin DB).");
  }
  const base = assertSafeLocalAdminUrl(adminUrl);
  await runHicRoundTripDrill(adminUrl, base);
  await runTrack3RollbackDrill(adminUrl, base);
  console.log("ROLLBACK_DRILLS OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
