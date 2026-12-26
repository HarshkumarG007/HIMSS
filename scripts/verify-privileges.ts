/**
 * Verifies the PostgreSQL closed-world least-privilege permission matrix for
 * `hims_app`, `hims_audit_reader`, `PUBLIC`, default ACLs, and AuditLog trigger guard.
 *
 * Usage:
 *   npm run verify:privileges
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";

const EXPECTED_HIMS_APP_GRANTS: Record<string, string[]> = {
  AbdmConsentRecord: ["INSERT", "SELECT", "UPDATE"],
  Admission: ["INSERT", "SELECT", "UPDATE"],
  ActiveMedication: ["INSERT", "SELECT", "UPDATE"],
  AiDraftReview: ["INSERT", "SELECT", "UPDATE"],
  AmbulanceDispatch: ["INSERT", "SELECT", "UPDATE"],
  AmbulanceUnit: ["INSERT", "SELECT", "UPDATE"],
  Appointment: ["INSERT", "SELECT", "UPDATE"],
  AssistanceApplication: ["INSERT", "SELECT", "UPDATE"],
  AuditChainState: [],
  AuditExport: ["INSERT", "SELECT"],
  AuditLog: ["INSERT", "SELECT"],
  Bed: ["INSERT", "SELECT", "UPDATE"],
  Bill: ["INSERT", "SELECT", "UPDATE"],
  BillItem: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  BloodUnit: ["INSERT", "SELECT", "UPDATE"],
  BreakGlassRequest: ["INSERT", "SELECT", "UPDATE"],
  CareConsent: ["INSERT", "SELECT", "UPDATE"],
  CarePlan: ["INSERT", "SELECT"],
  CarePlanItem: ["INSERT", "SELECT"],
  CarePlanReview: ["INSERT", "SELECT"],
  CareReferral: ["INSERT", "SELECT", "UPDATE"],
  CareService: ["INSERT", "SELECT", "UPDATE"],
  CashDrawerShift: ["INSERT", "SELECT", "UPDATE"],
  ClinicalAlert: ["INSERT", "SELECT", "UPDATE"],
  ClinicalAlertEvent: ["INSERT", "SELECT"],
  ClinicalIncident: ["INSERT", "SELECT"],
  Consultation: ["INSERT", "SELECT"],
  ConsultationAmendment: ["INSERT", "SELECT"],
  DataPrincipalRequest: ["INSERT", "SELECT", "UPDATE"],
  Department: ["INSERT", "SELECT", "UPDATE"],
  DietaryAssessment: ["INSERT", "SELECT"],
  Discharge: ["INSERT", "SELECT"],
  Doctor: ["INSERT", "SELECT", "UPDATE"],
  EmergencyTransfer: ["INSERT", "SELECT", "UPDATE"],
  Facility: ["INSERT", "SELECT", "UPDATE"],
  FacilityMembership: ["INSERT", "SELECT", "UPDATE"],
  FieldDraftSubmission: ["INSERT", "SELECT", "UPDATE"],
  FollowUpReminder: ["INSERT", "SELECT", "UPDATE"],
  GoodsReceipt: ["INSERT", "SELECT"],
  GroupSession: ["INSERT", "SELECT", "UPDATE"],
  GroupSessionAttendee: ["INSERT", "SELECT", "UPDATE"],
  IcuFlowsheetEntry: ["INSERT", "SELECT"],
  ImmunizationRecord: ["INSERT", "SELECT"],
  InsuranceClaim: ["INSERT", "SELECT", "UPDATE"],
  IntegrationOutboxEvent: ["INSERT", "SELECT", "UPDATE"],
  KioskDevice: ["INSERT", "SELECT", "UPDATE"],
  LabOrder: ["INSERT", "SELECT", "UPDATE"],
  LabResult: ["INSERT", "SELECT"],
  MedicationReconciliation: ["INSERT", "SELECT", "UPDATE"],
  LabTestCatalog: ["INSERT", "SELECT", "UPDATE"],
  LoginAttempt: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  MedicationCatalog: ["INSERT", "SELECT", "UPDATE"],
  MentalHealthAccessGrant: ["INSERT", "SELECT", "UPDATE"],
  MentalHealthNote: ["INSERT", "SELECT"],
  NotifiableDiseaseCase: ["INSERT", "SELECT", "UPDATE"],
  OrganReferralLog: ["INSERT", "SELECT", "UPDATE"],
  NotificationConsent: ["INSERT", "SELECT", "UPDATE"],
  NotificationDelivery: ["INSERT", "SELECT", "UPDATE"],
  Organization: ["INSERT", "SELECT", "UPDATE"],
  OtpChallenge: ["INSERT", "SELECT", "UPDATE"],
  OtBooking: ["INSERT", "SELECT", "UPDATE"],
  Patient: ["INSERT", "SELECT", "UPDATE"],
  PatientAllergy: ["INSERT", "SELECT", "UPDATE"],
  PatientCondition: ["INSERT", "SELECT", "UPDATE"],
  PatientDocument: ["INSERT", "SELECT"],
  PatientReportedOutcome: ["INSERT", "SELECT", "UPDATE"],
  PatientMergeLog: ["INSERT", "SELECT"],
  PatientVital: ["INSERT", "SELECT"],
  Payment: ["INSERT", "SELECT"],
  PharmacyBatch: ["INSERT", "SELECT", "UPDATE"],
  PharmacyDispense: ["INSERT", "SELECT"],
  PhysioYogaAssessment: ["INSERT", "SELECT"],
  PractitionerCredential: ["INSERT", "SELECT", "UPDATE"],
  PrescriptionItem: ["INSERT", "SELECT"],
  PriorityPolicy: ["INSERT", "SELECT", "UPDATE"],
  PurchaseOrder: ["INSERT", "SELECT", "UPDATE"],
  RuralClinicReferral: ["INSERT", "SELECT", "UPDATE"],
  SharedHealthRecordGrant: ["INSERT", "SELECT", "UPDATE"],
  QueueEvent: ["INSERT", "SELECT"],
  QueueSession: ["INSERT", "SELECT", "UPDATE"],
  QueueToken: ["INSERT", "SELECT", "UPDATE"],
  Resource: ["INSERT", "SELECT", "UPDATE"],
  Room: ["INSERT", "SELECT", "UPDATE"],
  ScheduleException: ["INSERT", "SELECT", "UPDATE"],
  ScheduleTemplate: ["INSERT", "SELECT", "UPDATE"],
  SlotInstance: ["INSERT", "SELECT", "UPDATE"],
  TariffItem: ["INSERT", "SELECT", "UPDATE"],
  TeleconsultSession: ["INSERT", "SELECT", "UPDATE"],
  TreatmentCostEstimate: ["INSERT", "SELECT", "UPDATE"],
  VoluntaryBloodDonor: ["INSERT", "SELECT", "UPDATE"],
  User: ["INSERT", "SELECT", "UPDATE"],
  UserMfaFactor: [],
  UserMfaRecoveryCode: [],
  MfaChallenge: [],
  PasswordResetToken: [],
  PlatformApprovalRequest: [],
  PlatformAuditChainState: [],
  PlatformAuditEvent: [],
  PlatformFeaturePolicy: [],
  PlatformGlobalLockdown: [],
  PlatformMfaChallenge: [],
  PlatformOwner: [],
  PlatformSession: [],
  WaitlistEntry: ["INSERT", "SELECT", "UPDATE"],
  Ward: ["INSERT", "SELECT", "UPDATE"],
  WellnessAssessment: ["INSERT", "SELECT"],
  _prisma_migrations: [],
};

const EXPECTED_PLATFORM_GRANTS: Record<string, string[]> = {
  PlatformApprovalRequest: ["INSERT", "SELECT", "UPDATE"],
  PlatformAuditChainState: [],
  PlatformAuditEvent: ["INSERT", "SELECT"],
  PlatformFeaturePolicy: ["INSERT", "SELECT", "UPDATE"],
  PlatformGlobalLockdown: ["INSERT", "SELECT", "UPDATE"],
  PlatformMfaChallenge: [],
  PlatformOwner: ["INSERT", "SELECT", "UPDATE"],
  PlatformSession: ["INSERT", "SELECT", "UPDATE"],
};

const EXPECTED_AUDIT_READER_GRANTS: Record<string, string[]> = {
  AuditExport: ["SELECT"],
  AuditLog: ["SELECT"],
};

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`PRIVILEGE CHECK FAILED: ${msg}`);
  }
}

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Missing DATABASE_URL / MIGRATION_DATABASE_URL");
  }

  const prisma = createPgPrismaClient(url);

  try {
    const [roles, memberships, publicTables, publicFuncs, appFuncs, readerFuncs, publicSchema, roleGrants, defaultAcls, triggerFn, sequencePrivs] =
      await Promise.all([
        prisma.$queryRaw<
          Array<{
            rolname: string;
            rolsuper: boolean;
            rolcreaterole: boolean;
            rolcreatedb: boolean;
            rolbypassrls: boolean;
            rolreplication: boolean;
            rolcanlogin: boolean;
          }>
        >`
          SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication, rolcanlogin
          FROM pg_roles
          WHERE rolname IN ('hims_app', 'hims_audit_reader', 'hims_platform')
        `,
        prisma.$queryRaw<Array<{ role_name: string; member_name: string }>>`
          SELECT r.rolname AS role_name, m.rolname AS member_name
          FROM pg_auth_members a
          JOIN pg_roles r ON r.oid = a.roleid
          JOIN pg_roles m ON m.oid = a.member
          WHERE m.rolname IN ('hims_app', 'hims_audit_reader', 'hims_platform')
        `,
        prisma.$queryRaw<Array<{ table_name: string; privilege_type: string }>>`
          SELECT table_name, privilege_type
          FROM information_schema.role_table_grants
          WHERE table_schema = 'public' AND grantee = 'PUBLIC'
        `,
        prisma.$queryRaw<Array<{ routine_name: string; privilege_type: string }>>`
          SELECT routine_name, privilege_type
          FROM information_schema.routine_privileges
          WHERE routine_schema = 'public' AND grantee = 'PUBLIC'
        `,
        prisma.$queryRaw<Array<{ routine_name: string; privilege_type: string }>>`
          SELECT routine_name, privilege_type
          FROM information_schema.routine_privileges
          WHERE routine_schema = 'public'
            AND grantee = 'hims_app'
            AND routine_name IN (
              'next_uhid_seq',
              'next_bill_seq',
              'lookup_user_for_login',
              'load_session_user_context',
              'list_user_facilities',
              'record_anonymous_login_failure',
              'create_user_with_membership',
              'resolve_kiosk_device',
              'resolve_queue_token_by_code',
              'resolve_shared_record_grant_by_hash',
              'evaluate_platform_feature_gate',
              'resolve_active_facility_by_code',
              'list_active_facility_contexts',
              'user_has_other_org_membership',
              'user_has_other_facility_membership',
              'get_user_mfa_status',
              'read_enroll_mfa_challenge',
              'create_mfa_challenge',
              'begin_mfa_enrollment',
              'get_pending_mfa_secret',
              'activate_mfa_enrollment',
              'read_mfa_challenge_material',
              'record_mfa_challenge_failure',
              'complete_mfa_challenge_totp',
              'complete_mfa_challenge_recovery',
              'get_user_mfa_secret_for_disable',
              'disable_user_mfa',
              'request_password_reset_token',
              'confirm_password_reset_token',
              'reserve_mfa_challenge_attempt',
              'invalidate_user_auth_artifacts'
            )
          ORDER BY routine_name
        `,
        prisma.$queryRaw<Array<{ routine_name: string; privilege_type: string }>>`
          SELECT routine_name, privilege_type
          FROM information_schema.routine_privileges
          WHERE routine_schema = 'public'
            AND grantee = 'hims_audit_reader'
        `,
        prisma.$queryRaw<
          Array<{
            public_usage: boolean;
            app_usage: boolean;
            app_create: boolean;
            reader_usage: boolean;
            reader_create: boolean;
          }>
        >`
          SELECT
            has_schema_privilege('public', 'public', 'USAGE') AS public_usage,
            has_schema_privilege('hims_app', 'public', 'USAGE') AS app_usage,
            has_schema_privilege('hims_app', 'public', 'CREATE') AS app_create,
            has_schema_privilege('hims_audit_reader', 'public', 'USAGE') AS reader_usage,
            has_schema_privilege('hims_audit_reader', 'public', 'CREATE') AS reader_create
        `,
        prisma.$queryRaw<Array<{ grantee: string; table_name: string; privilege_type: string }>>`
          SELECT grantee, table_name, privilege_type
          FROM information_schema.role_table_grants
          WHERE table_schema = 'public'
            AND grantee IN ('hims_app', 'hims_audit_reader', 'hims_platform')
          ORDER BY grantee, table_name, privilege_type
        `,
        prisma.$queryRaw<Array<{ role_name: string; objtype: string; acl: string }>>`
          SELECT defaclrole::regrole::text AS role_name, defaclobjtype::text AS objtype, defaclacl::text AS acl
          FROM pg_default_acl
          WHERE defaclnamespace = 'public'::regnamespace
            AND (
              defaclacl::text LIKE '%hims_app=%'
              OR defaclacl::text LIKE '%hims_audit_reader=%'
              OR defaclacl::text LIKE '%hims_platform=%'
            )
        `,
        prisma.$queryRaw<Array<{ prosrc: string }>>`
          SELECT p.prosrc
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = 'prevent_audit_log_mutation'
        `,
        prisma.$queryRaw<
          Array<{
            sequencename: string;
            public_usage: boolean;
            public_update: boolean;
            app_usage: boolean;
            app_select: boolean;
            app_update: boolean;
            reader_usage: boolean;
            reader_select: boolean;
            plat_usage: boolean;
            plat_select: boolean;
            plat_update: boolean;
          }>
        >`
          SELECT
            sequencename::text AS sequencename,
            has_sequence_privilege('public', format('%I.%I', schemaname, sequencename), 'USAGE') AS public_usage,
            has_sequence_privilege('public', format('%I.%I', schemaname, sequencename), 'UPDATE') AS public_update,
            has_sequence_privilege('hims_app', format('%I.%I', schemaname, sequencename), 'USAGE') AS app_usage,
            has_sequence_privilege('hims_app', format('%I.%I', schemaname, sequencename), 'SELECT') AS app_select,
            has_sequence_privilege('hims_app', format('%I.%I', schemaname, sequencename), 'UPDATE') AS app_update,
            has_sequence_privilege('hims_audit_reader', format('%I.%I', schemaname, sequencename), 'USAGE') AS reader_usage,
            has_sequence_privilege('hims_audit_reader', format('%I.%I', schemaname, sequencename), 'SELECT') AS reader_select,
            has_sequence_privilege('hims_platform', format('%I.%I', schemaname, sequencename), 'USAGE') AS plat_usage,
            has_sequence_privilege('hims_platform', format('%I.%I', schemaname, sequencename), 'SELECT') AS plat_select,
            has_sequence_privilege('hims_platform', format('%I.%I', schemaname, sequencename), 'UPDATE') AS plat_update
          FROM pg_sequences
          WHERE schemaname = 'public'
            AND (
              sequencename = 'AuditLog_seq_seq'
              OR sequencename = 'PlatformAuditEvent_seq_seq'
              OR sequencename LIKE 'uhid\\_%\\_seq' ESCAPE '\\'
              OR sequencename LIKE 'bill\\_%\\_seq' ESCAPE '\\'
            )
          ORDER BY sequencename
        `,
      ]);

    assert(roles.length >= 2 && roles.length <= 3, `Expected 2 or 3 restricted roles, found ${roles.length}`);
    for (const r of roles) {
      assert(!r.rolsuper && !r.rolcreaterole && !r.rolcreatedb && !r.rolbypassrls && !r.rolreplication && r.rolcanlogin, `Role ${r.rolname} has unsafe cluster flags`);
    }

    assert(memberships.length === 0, `Restricted roles must not inherit parent roles: ${JSON.stringify(memberships)}`);
    assert(publicTables.length === 0, `PUBLIC still holds table grants: ${JSON.stringify(publicTables)}`);
    assert(publicFuncs.length === 0, `PUBLIC still holds function grants: ${JSON.stringify(publicFuncs)}`);
    const expectedAppFuncs = [
      "activate_mfa_enrollment",
      "begin_mfa_enrollment",
      "complete_mfa_challenge_recovery",
      "complete_mfa_challenge_totp",
      "confirm_password_reset_token",
      "create_mfa_challenge",
      "create_user_with_membership",
      "disable_user_mfa",
      "evaluate_platform_feature_gate",
      "get_pending_mfa_secret",
      "get_user_mfa_secret_for_disable",
      "get_user_mfa_status",
      "invalidate_user_auth_artifacts",
      "list_active_facility_contexts",
      "list_user_facilities",
      "load_session_user_context",
      "lookup_user_for_login",
      "next_bill_seq",
      "next_uhid_seq",
      "read_enroll_mfa_challenge",
      "read_mfa_challenge_material",
      "record_anonymous_login_failure",
      "record_mfa_challenge_failure",
      "request_password_reset_token",
      "reserve_mfa_challenge_attempt",
      "resolve_active_facility_by_code",
      "resolve_kiosk_device",
      "resolve_queue_token_by_code",
      "resolve_shared_record_grant_by_hash",
      "user_has_other_facility_membership",
      "user_has_other_org_membership",
    ].join(",");
    assert(
      appFuncs.map((f) => f.routine_name).join(",") === expectedAppFuncs,
      `hims_app must hold EXECUTE on exactly 31 SECURITY DEFINER helpers (incl. evaluate_platform_feature_gate ONLY), got ${JSON.stringify(appFuncs)}`
    );
    assert(readerFuncs.length === 0, `hims_audit_reader must hold zero function grants: ${JSON.stringify(readerFuncs)}`);
    assert(publicSchema.length === 1, "Failed reading schema privileges");
    assert(!publicSchema[0].public_usage, "PUBLIC must not have USAGE on schema public");
    assert(publicSchema[0].app_usage && !publicSchema[0].app_create, "hims_app must have USAGE only (no CREATE) on public");
    assert(publicSchema[0].reader_usage && !publicSchema[0].reader_create, "hims_audit_reader must have USAGE only (no CREATE) on public");
    assert(defaultAcls.length === 0, `Unintended default ACLs remain for restricted roles: ${JSON.stringify(defaultAcls)}`);
    assert(triggerFn.length === 1 && triggerFn[0].prosrc.includes("pg_has_role"), "prevent_audit_log_mutation() missing owner role check");

    const actualByGrantee = new Map<string, Map<string, string[]>>();
    for (const row of roleGrants) {
      if (!actualByGrantee.has(row.grantee)) actualByGrantee.set(row.grantee, new Map());
      const tblMap = actualByGrantee.get(row.grantee)!;
      if (!tblMap.has(row.table_name)) tblMap.set(row.table_name, []);
      tblMap.get(row.table_name)!.push(row.privilege_type);
    }

    const appMap = actualByGrantee.get("hims_app") ?? new Map<string, string[]>();
    for (const [table, expected] of Object.entries(EXPECTED_HIMS_APP_GRANTS)) {
      const actual = [...(appMap.get(table) ?? [])].sort();
      assert(
        JSON.stringify(actual) === JSON.stringify(expected),
        `hims_app grant mismatch on "${table}": expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
      );
    }
    for (const table of appMap.keys()) {
      assert(table in EXPECTED_HIMS_APP_GRANTS, `Unexpected table grant for hims_app on "${table}"`);
    }

    const readerMap = actualByGrantee.get("hims_audit_reader") ?? new Map<string, string[]>();
    for (const [table, expected] of Object.entries(EXPECTED_AUDIT_READER_GRANTS)) {
      const actual = [...(readerMap.get(table) ?? [])].sort();
      assert(
        JSON.stringify(actual) === JSON.stringify(expected),
        `hims_audit_reader grant mismatch on "${table}": expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
      );
    }
    for (const table of readerMap.keys()) {
      assert(table in EXPECTED_AUDIT_READER_GRANTS, `Unexpected table grant for hims_audit_reader on "${table}"`);
    }

    assert(sequencePrivs.length >= 21, `Expected >= 21 runtime sequences (AuditLog_seq_seq + uhid/bill 2026..2035), found ${sequencePrivs.length}`);
    for (const seq of sequencePrivs) {
      assert(!seq.public_usage && !seq.public_update, `PUBLIC must not hold privileges on sequence ${seq.sequencename}`);
      if (seq.sequencename === "PlatformAuditEvent_seq_seq") {
        assert(!seq.app_usage && !seq.app_select && !seq.app_update, `hims_app must NOT access ${seq.sequencename}`);
      } else {
        assert(seq.app_usage && seq.app_select, `hims_app must have USAGE + SELECT on sequence ${seq.sequencename}`);
        assert(!seq.app_update, `hims_app must NOT have UPDATE (setval) on sequence ${seq.sequencename}`);
      }
      assert(!seq.reader_usage && !seq.reader_select, `hims_audit_reader must not access sequence ${seq.sequencename}`);
    }

    const requirePlatformRole = process.argv.includes("--require-platform-role");
    const hasPlatformRole = roles.some((r) => r.rolname === "hims_platform");
    assert(!requirePlatformRole || hasPlatformRole, "Required role hims_platform is missing");
    if (hasPlatformRole) {
      for (const seq of sequencePrivs) {
        if (seq.sequencename === "PlatformAuditEvent_seq_seq") {
          assert(seq.plat_usage && seq.plat_select && !seq.plat_update, `hims_platform must have USAGE+SELECT (no UPDATE) on ${seq.sequencename}`);
        } else {
          assert(!seq.plat_usage && !seq.plat_select && !seq.plat_update, `hims_platform must NOT access hospital sequence ${seq.sequencename}`);
        }
      }
      const platMap = actualByGrantee.get("hims_platform") ?? new Map<string, string[]>();
      for (const [table, expected] of Object.entries(EXPECTED_PLATFORM_GRANTS)) {
        const actual = [...(platMap.get(table) ?? [])].sort();
        assert(
          JSON.stringify(actual) === JSON.stringify(expected),
          `hims_platform grant mismatch on "${table}": expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
        );
      }
      for (const table of platMap.keys()) {
        assert(table in EXPECTED_PLATFORM_GRANTS, `Unexpected hospital/foreign table grant for hims_platform on "${table}"`);
      }

      const [platFuncs, platSchema] = await Promise.all([
        prisma.$queryRaw<Array<{ routine_name: string }>>`
          SELECT routine_name::text AS routine_name
          FROM information_schema.routine_privileges
          WHERE routine_schema = 'public' AND grantee = 'hims_platform'
          ORDER BY routine_name
        `,
        prisma.$queryRaw<Array<{ plat_usage: boolean; plat_create: boolean }>>`
          SELECT
            has_schema_privilege('hims_platform', 'public', 'USAGE') AS plat_usage,
            has_schema_privilege('hims_platform', 'public', 'CREATE') AS plat_create
        `,
      ]);
      const expectedPlatFuncs = [
        "consume_platform_mfa_challenge_recovery",
        "consume_platform_mfa_challenge_totp",
        "consume_platform_passkey_login",
        "create_platform_mfa_challenge",
        "evaluate_platform_feature_gate",
        "is_active_platform_principal",
        "is_platform_owner",
        "lookup_platform_owner_by_email",
        "platform_owner_verify_step_up_totp",
        "read_platform_session_by_hash",
        "record_platform_anonymous_audit",
        "record_platform_owner_auth_failure",
        "reserve_platform_mfa_challenge_attempt",
        "reserve_platform_passkey_challenge",
      ].join(",");
      assert(
        platFuncs.map((f) => f.routine_name).join(",") === expectedPlatFuncs,
        `hims_platform must hold EXECUTE on exactly 14 platform RPCs, got ${JSON.stringify(platFuncs)}`
      );
      assert(
        platSchema.length === 1 && platSchema[0].plat_usage && !platSchema[0].plat_create,
        "hims_platform must have USAGE only (no CREATE) on schema public"
      );
    }

    console.log(
      `PRIVILEGES OK: hims_app (0 Platform* table grants; 31 SECURITY DEFINER helpers incl. evaluate_platform_feature_gate ONLY), hims_platform (${hasPlatformRole ? "6 non-clinical Platform* tables; 0 hospital grants" : "absent"}), and hims_audit_reader (AuditLog + AuditExport SELECT-only, 0 functions) verified.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
