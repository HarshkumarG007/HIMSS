-- Milestone 02 (Stage 2): Idempotent Least-Privilege PostgreSQL Hardening Script
-- Executed as the database owner / migration operator (e.g., neondb_owner on Neon, postgres on CI).
-- Prerequisites: Roles `hims_app` and `hims_audit_reader` must already exist
-- (provisioned via Neon create_postgres_role on Neon branches, or local test script on localhost/CI).

DO $$
DECLARE
  v_owner text;
BEGIN
  SELECT pg_get_userbyid(c.relowner)
    INTO v_owner
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'AuditLog'
    AND c.relkind = 'r';

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Table public."AuditLog" not found; run prisma migrate deploy first';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    RAISE EXCEPTION 'Role "hims_app" does not exist; provision it via Neon before applying privileges';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    RAISE EXCEPTION 'Role "hims_audit_reader" does not exist; provision it via Neon before applying privileges';
  END IF;

  -- Enforce least-privilege cluster flags (assert rather than ALTER for managed cloud roles)
  IF EXISTS (
    SELECT 1
    FROM pg_roles
    WHERE rolname IN ('hims_app', 'hims_audit_reader')
      AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'Restricted role holds unexpected superuser/elevated cluster flags or lacks LOGIN';
  END IF;

  -- Strip all inherited PUBLIC grants and blanket role defaults in schema public
  EXECUTE 'REVOKE ALL ON SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO "hims_app"', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO "hims_audit_reader"', current_database());

  -- Lock future default privileges for the migration owner (fail-closed for future tables)
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, "hims_app", "hims_audit_reader"', v_owner);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, "hims_app", "hims_audit_reader"', v_owner);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, "hims_app", "hims_audit_reader"', v_owner);

  -- Schema USAGE only (strictly NO CREATE privilege on public)
  EXECUTE 'GRANT USAGE ON SCHEMA public TO "hims_app"';
  EXECUTE 'GRANT USAGE ON SCHEMA public TO "hims_audit_reader"';

  -- 1) hims_app: Read + Insert + Update (NO DELETE, NO TRUNCATE) on operational/clinical & tenant tables
  EXECUTE 'GRANT SELECT, INSERT, UPDATE ON
    "Organization",
    "Facility",
    "Department",
    "FacilityMembership",
    "User",
    "Patient",
    "Doctor",
    "Appointment",
    "Ward",
    "Bed",
    "Admission",
    "Bill",
    "Room",
    "Resource",
    "PriorityPolicy",
    "ScheduleTemplate",
    "ScheduleException",
    "SlotInstance",
    "QueueSession",
    "KioskDevice",
    "QueueToken",
    "PatientAllergy",
    "WaitlistEntry",
    "NotificationDelivery",
    "OtpChallenge",
    "NotificationConsent",
    "PractitionerCredential",
    "CareService",
    "CareReferral",
    "CareConsent",
    "GroupSession",
    "GroupSessionAttendee",
    "MentalHealthAccessGrant",
    "PatientCondition",
    "ActiveMedication",
    "MedicationCatalog",
    "PharmacyBatch",
    "PurchaseOrder",
    "LabTestCatalog",
    "LabOrder",
    "TariffItem",
    "InsuranceClaim",
    "CashDrawerShift",
    "TeleconsultSession",
    "OtBooking",
    "BloodUnit",
    "AmbulanceUnit",
    "AmbulanceDispatch",
    "NotifiableDiseaseCase",
    "FieldDraftSubmission",
    "DataPrincipalRequest",
    "BreakGlassRequest",
    "IntegrationOutboxEvent",
    "AiDraftReview",
    "FollowUpReminder",
    "AbdmConsentRecord",
    "ClinicalAlert",
    "MedicationReconciliation",
    "PatientReportedOutcome",
    "TreatmentCostEstimate",
    "AssistanceApplication",
    "EmergencyTransfer",
    "RuralClinicReferral",
    "SharedHealthRecordGrant",
    "VoluntaryBloodDonor",
    "OrganReferralLog"
  TO "hims_app"';

  -- 2) hims_app: Read + Insert + Update + Delete strictly on pre-discharge line items & rate-limit buckets
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON
    "BillItem",
    "LoginAttempt"
  TO "hims_app"';

  -- 3) hims_app: Strict append-only (SELECT + INSERT ONLY; ZERO UPDATE/DELETE/TRUNCATE) on financial/clinical/audit ledgers
  EXECUTE 'GRANT SELECT, INSERT ON
    "AuditLog",
    "AuditExport",
    "Payment",
    "Consultation",
    "PrescriptionItem",
    "Discharge",
    "QueueEvent",
    "PatientVital",
    "ConsultationAmendment",
    "PatientMergeLog",
    "DietaryAssessment",
    "CarePlan",
    "CarePlanItem",
    "PhysioYogaAssessment",
    "MentalHealthNote",
    "WellnessAssessment",
    "CarePlanReview",
    "PatientDocument",
    "GoodsReceipt",
    "PharmacyDispense",
    "LabResult",
    "IcuFlowsheetEntry",
    "ImmunizationRecord",
    "ClinicalAlertEvent",
    "ClinicalIncident"
  TO "hims_app"';

  IF to_regprocedure('public.canonicalize_jsonb(jsonb)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.canonicalize_jsonb(jsonb) FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;
  IF to_regprocedure('public.audit_log_seal_chain()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;
  IF to_regprocedure('public.audit_log_purge_sync()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;
  IF to_regprocedure('public.prevent_signed_medrec_mutation()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.prevent_signed_medrec_mutation() FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;
  IF to_regprocedure('public.enforce_clinical_alert_lifecycle()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.enforce_clinical_alert_lifecycle() FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;
  IF to_regprocedure('public.enforce_emergency_transfer_lifecycle()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.enforce_emergency_transfer_lifecycle() FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;
  IF to_regprocedure('public.enforce_share_grant_lifecycle()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.enforce_share_grant_lifecycle() FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;
  IF to_regprocedure('public.enforce_organ_referral_lifecycle()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.enforce_organ_referral_lifecycle() FROM PUBLIC, "hims_app", "hims_audit_reader"';
  END IF;

  -- _prisma_migrations & AuditChainState remain completely inaccessible (0 grants) to both runtime & audit_reader

  -- 4) hims_app: Lock-free identity & per-year sequence allocation ONLY (USAGE/SELECT; ZERO UPDATE/setval)
  --    plus SECURITY DEFINER year helpers next_uhid_seq(int) / next_bill_seq(int)
  IF to_regclass('public."AuditLog_seq_seq"') IS NOT NULL THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public."AuditLog_seq_seq" TO "hims_app"';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'uhid_2026_seq')
     OR NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'bill_2026_seq') THEN
    RAISE EXCEPTION 'Required per-year sequences ("uhid_2026_seq", "bill_2026_seq") missing; run prisma migrate deploy first';
  END IF;

  DECLARE
    v_seq record;
  BEGIN
    FOR v_seq IN
      SELECT sequencename
      FROM pg_sequences
      WHERE schemaname = 'public'
        AND (sequencename LIKE 'uhid_%_seq' OR sequencename LIKE 'bill_%_seq')
    LOOP
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO "hims_app"', v_seq.sequencename);
    END LOOP;
  END;

  IF to_regprocedure('public.next_uhid_seq(integer)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.next_uhid_seq(integer) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.next_uhid_seq(integer) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.next_bill_seq(integer)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.next_bill_seq(integer) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.next_bill_seq(integer) TO "hims_app"';
  END IF;

  -- Phase 17 Step 2: SECURITY DEFINER tenant-boundary auth & user-onboarding helpers (hims_app ONLY)
  IF to_regprocedure('public.lookup_user_for_login(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.lookup_user_for_login(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.lookup_user_for_login(text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.load_session_user_context(text,text,text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.load_session_user_context(text,text,text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.load_session_user_context(text,text,text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.record_anonymous_login_failure(text,text,text,text,text,text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.record_anonymous_login_failure(text,text,text,text,text,text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_anonymous_login_failure(text,text,text,text,text,text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.create_user_with_membership(text,text,text,text,text,"UserRole",boolean,text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.create_user_with_membership(text,text,text,text,text,"UserRole",boolean,text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.create_user_with_membership(text,text,text,text,text,"UserRole",boolean,text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.list_user_facilities(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.list_user_facilities(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.list_user_facilities(text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.resolve_kiosk_device(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_kiosk_device(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_kiosk_device(text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.resolve_queue_token_by_code(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_queue_token_by_code(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_queue_token_by_code(text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.resolve_shared_record_grant_by_hash(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_shared_record_grant_by_hash(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_shared_record_grant_by_hash(text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.resolve_active_facility_by_code(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_active_facility_by_code(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_active_facility_by_code(text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.list_active_facility_contexts()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.list_active_facility_contexts() FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.list_active_facility_contexts() TO "hims_app"';
  END IF;
  IF to_regprocedure('public.user_has_other_org_membership(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.user_has_other_org_membership(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.user_has_other_org_membership(text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.user_has_other_facility_membership(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.user_has_other_facility_membership(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.user_has_other_facility_membership(text) TO "hims_app"';
  END IF;

  -- Track 3 / T3.1: Encrypted TOTP STAFF_MFA SECURITY DEFINER helpers (0 direct table grants)
  DECLARE
    v_mfa_sig text;
    v_mfa_sigs text[] := ARRAY[
      'public.get_user_mfa_status(text)',
      'public.read_enroll_mfa_challenge(text)',
      'public.create_mfa_challenge(text,text,text,text,"UserRole",text,text,timestamp)',
      'public.begin_mfa_enrollment(text,text,text,integer,text)',
      'public.get_pending_mfa_secret(text,text)',
      'public.activate_mfa_enrollment(text,text,bigint,text[],text[],text)',
      'public.read_mfa_challenge_material(text)',
      'public.record_mfa_challenge_failure(text)',
      'public.complete_mfa_challenge_totp(text,bigint)',
      'public.complete_mfa_challenge_recovery(text,text)',
      'public.get_user_mfa_secret_for_disable(text)',
      'public.disable_user_mfa(text,text,bigint,text)'
    ];
  BEGIN
    FOREACH v_mfa_sig IN ARRAY v_mfa_sigs LOOP
      IF to_regprocedure(v_mfa_sig) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, "hims_audit_reader"', v_mfa_sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO "hims_app"', v_mfa_sig);
      END IF;
    END LOOP;
  END;

  -- Track 3 / T3.2: Global PasswordResetToken SECURITY DEFINER helpers (0 direct table grants)
  IF to_regprocedure('public.request_password_reset_token(text,text,text,text,timestamp)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.request_password_reset_token(text,text,text,text,timestamp) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.request_password_reset_token(text,text,text,text,timestamp) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.confirm_password_reset_token(text,text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.confirm_password_reset_token(text,text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.confirm_password_reset_token(text,text) TO "hims_app"';
  END IF;

  -- Track 3.6: Atomic MFA attempt reservation & admin auth artifact invalidation helpers
  IF to_regprocedure('public.reserve_mfa_challenge_attempt(text,text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.reserve_mfa_challenge_attempt(text,text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.reserve_mfa_challenge_attempt(text,text) TO "hims_app"';
  END IF;
  IF to_regprocedure('public.invalidate_user_auth_artifacts(text,boolean,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.invalidate_user_auth_artifacts(text,boolean,boolean,boolean) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.invalidate_user_auth_artifacts(text,boolean,boolean,boolean) TO "hims_app"';
  END IF;

  -- TASK 002.1: Strict DB-role separation between hospital `hims_app` and platform `hims_platform`.
  -- `hims_app` holds EXECUTE strictly on read-only evaluate_platform_feature_gate(text) (ZERO Platform* table grants!).
  -- `hims_platform` holds ZERO hospital/clinical/patient/User/AuditLog grants and ONLY non-clinical Platform* grants.
  IF to_regprocedure('public.evaluate_platform_feature_gate(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.evaluate_platform_feature_gate(text) FROM PUBLIC, "hims_audit_reader"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.evaluate_platform_feature_gate(text) TO "hims_app"';
  END IF;

  DECLARE
    v_plat_sig text;
    v_plat_sigs text[] := ARRAY[
      'public.guard_platform_audit_chain_state()',
      'public.platform_audit_seal_chain()',
      'public.enforce_platform_approval_lifecycle()',
      'public.is_active_platform_principal(text)',
      'public.is_platform_owner(text)',
      'public.lookup_platform_owner_by_email(text)',
      'public.read_platform_session_by_hash(text)',
      'public.record_platform_anonymous_audit(text,text,text,text,"PlatformAuditOutcome",text,jsonb)',
      'public.record_platform_owner_auth_failure(text,integer,integer)',
      'public.create_platform_mfa_challenge(text,text,text,text,timestamp)',
      'public.reserve_platform_mfa_challenge_attempt(text)',
      'public.consume_platform_mfa_challenge_totp(text,bigint)',
      'public.consume_platform_mfa_challenge_recovery(text,text)',
      'public.reserve_platform_passkey_challenge(text)',
      'public.consume_platform_passkey_login(text,text,integer)',
      'public.platform_owner_verify_step_up_totp(text,text,bigint)'
    ];
  BEGIN
    FOREACH v_plat_sig IN ARRAY v_plat_sigs LOOP
      IF to_regprocedure(v_plat_sig) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, "hims_app", "hims_audit_reader"', v_plat_sig);
      END IF;
    END LOOP;
  END;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_platform') THEN
    IF EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname = 'hims_platform'
        AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR NOT rolcanlogin)
    ) THEN
      RAISE EXCEPTION 'Role "hims_platform" holds unexpected elevated cluster flags or lacks LOGIN';
    END IF;
    EXECUTE 'REVOKE ALL ON SCHEMA public FROM "hims_platform"';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "hims_platform"';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM "hims_platform"';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM "hims_platform"';
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO "hims_platform"', current_database());
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM "hims_platform"', v_owner);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM "hims_platform"', v_owner);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM "hims_platform"', v_owner);
    EXECUTE 'GRANT USAGE ON SCHEMA public TO "hims_platform"';

    IF to_regclass('public."PlatformOwner"') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT, INSERT, UPDATE ON "PlatformOwner", "PlatformSession", "PlatformFeaturePolicy", "PlatformGlobalLockdown", "PlatformApprovalRequest" TO "hims_platform"';
      EXECUTE 'GRANT SELECT, INSERT ON "PlatformAuditEvent" TO "hims_platform"';
      IF to_regclass('public."PlatformAuditEvent_seq_seq"') IS NOT NULL THEN
        EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public."PlatformAuditEvent_seq_seq" TO "hims_platform"';
      END IF;
      DECLARE
        v_pexec text;
        v_pexecs text[] := ARRAY[
          'public.is_active_platform_principal(text)',
          'public.is_platform_owner(text)',
          'public.lookup_platform_owner_by_email(text)',
          'public.read_platform_session_by_hash(text)',
          'public.evaluate_platform_feature_gate(text)',
          'public.record_platform_anonymous_audit(text,text,text,text,"PlatformAuditOutcome",text,jsonb)',
          'public.record_platform_owner_auth_failure(text,integer,integer)',
          'public.create_platform_mfa_challenge(text,text,text,text,timestamp)',
          'public.reserve_platform_mfa_challenge_attempt(text)',
          'public.consume_platform_mfa_challenge_totp(text,bigint)',
          'public.consume_platform_mfa_challenge_recovery(text,text)',
          'public.reserve_platform_passkey_challenge(text)',
          'public.consume_platform_passkey_login(text,text,integer)',
          'public.platform_owner_verify_step_up_totp(text,text,bigint)'
        ];
      BEGIN
        FOREACH v_pexec IN ARRAY v_pexecs LOOP
          IF to_regprocedure(v_pexec) IS NOT NULL THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO "hims_platform"', v_pexec);
          END IF;
        END LOOP;
      END;
    END IF;
  END IF;

  -- 5) hims_audit_reader: Read-only SELECT strictly on AuditLog & AuditExport (0 PII/PHI/credential tables, 0 sequences, 0 mutations)
  EXECUTE 'GRANT SELECT ON "AuditLog", "AuditExport" TO "hims_audit_reader"';
END $$;
