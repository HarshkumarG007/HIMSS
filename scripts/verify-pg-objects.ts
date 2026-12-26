/**
 * Explicit PostgreSQL catalog verifier for custom indexes, CHECK constraints, triggers, and foreign keys
 * that Prisma schema drift (`migrate diff`) does not natively verify.
 * Usage: npm run verify:pg-objects
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";

const prisma = createPgPrismaClient(process.env.DATABASE_URL || "");

const REQUIRED_PARTIAL_INDEXES = [
  "uniq_doctor_active_appointment_slot",
  "uniq_active_admission_patient",
  "uniq_active_admission_bed",
] as const;

const REQUIRED_E1_INDEXES = [
  "LoginAttempt_lockedUntil_idx",
  "LoginAttempt_updatedAt_idx",
  "Patient_org_fac_canon_name_phone_idx",
  "Consultation_authoredByUserId_idx",
] as const;

const REQUIRED_GATE3_INDEXES = [
  "Patient_organizationId_facilityId_createdAt_idx",
  "Appointment_organizationId_facilityId_scheduledAt_idx",
  "Admission_attendingDoctorId_admissionAt_idx",
  "Bill_organizationId_facilityId_createdAt_idx",
  "idx_bill_open_balance",
  "Discharge_dischargeAt_idx",
  "AuditLog_createdAt_idx",
] as const;

const REQUIRED_TENANT_INDEXES = [
  "Organization_slug_key",
  "Facility_organizationId_code_key",
  "Department_facilityId_code_key",
  "FacilityMembership_userId_facilityId_key",
  "Doctor_facilityId_userId_key",
  "Doctor_organizationId_facilityId_department_active_idx",
  "Patient_organizationId_uhid_key",
  "Ward_facilityId_name_key",
  "Bill_facilityId_billNumber_key",
  "AuditLog_organizationId_facilityId_createdAt_idx",
  "AuditExport_organizationId_facilityId_createdAt_idx",
  "Room_facilityId_code_key",
  "Room_org_fac_status_idx",
  "Resource_facilityId_code_key",
  "Resource_org_fac_kind_status_idx",
  "PriorityPolicy_org_fac_active_idx",
  "uniq_priority_policy_fac_default",
  "uniq_priority_policy_dept_active",
  "SchedTpl_fac_doc_day_start_key",
  "SchedTpl_org_fac_day_active_idx",
  "SchedExc_org_fac_date_idx",
  "SlotInst_fac_doc_start_key",
  "SlotInst_org_fac_date_stat_idx",
  "QueueSess_fac_doc_date_key",
  "QueueSess_org_fac_date_stat_idx",
  "KioskDevice_tokenHash_key",
  "KioskDevice_fac_code_key",
  "KioskDevice_org_fac_act_idx",
  "Appointment_fac_idem_key",
  "Appointment_slotId_idx",
  "uniq_active_patient_slot",
  "QueueTok_appointmentId_key",
  "QueueTok_accessCodeHash_key",
  "QueueTok_sess_seq_key",
  "QueueTok_org_fac_sess_stat_idx",
  "QueueTok_queue_order_idx",
  "QueueTok_fac_slot_stat_idx",
  "QueueEvt_org_fac_tok_idx",
  "QueueEvt_sess_created_idx",
  "PatientAllergy_org_fac_pat_idx",
  "PatientVital_org_fac_pat_idx",
  "ConsultAmend_org_fac_con_idx",
  "MergeLog_org_fac_src_idx",
  "MergeLog_org_fac_tgt_idx",
  "Waitlist_offerTokenHash_key",
  "Waitlist_acceptedApptId_key",
  "Waitlist_fac_idem_key",
  "Waitlist_org_fac_stat_date_idx",
  "NotifDeliv_fac_idem_key",
  "NotifDeliv_org_fac_stat_idx",
  "NotifDeliv_org_fac_ext_idx",
  "OtpChal_org_fac_phone_idx",
  "NotifConsent_fac_phone_ch_key",
  "NotifConsent_org_fac_ch_idx",
  "UserMfaFactor_userId_key",
  "MfaRecov_factor_hash_key",
  "MfaRecov_user_state_idx",
  "MfaChal_hash_key",
  "MfaChal_user_purp_exp_idx",
  "PassReset_hash_key",
  "PassReset_user_exp_idx",
] as const;

const REQUIRED_RLS_TABLES = [
  "Organization",
  "Facility",
  "Department",
  "FacilityMembership",
  "User",
  "Doctor",
  "Patient",
  "Appointment",
  "Consultation",
  "PrescriptionItem",
  "Ward",
  "Bed",
  "Admission",
  "Bill",
  "BillItem",
  "Payment",
  "Discharge",
  "AuditLog",
  "AuditExport",
  "Room",
  "Resource",
  "PriorityPolicy",
  "ScheduleTemplate",
  "ScheduleException",
  "SlotInstance",
  "QueueSession",
  "KioskDevice",
  "QueueToken",
  "QueueEvent",
  "PatientAllergy",
  "PatientVital",
  "ConsultationAmendment",
  "PatientMergeLog",
  "WaitlistEntry",
  "NotificationDelivery",
  "OtpChallenge",
  "NotificationConsent",
  "UserMfaFactor",
  "UserMfaRecoveryCode",
  "MfaChallenge",
  "PasswordResetToken",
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
  "PatientCondition",
  "ActiveMedication",
  "PatientDocument",
  "MedicationCatalog",
  "PharmacyBatch",
  "PurchaseOrder",
  "GoodsReceipt",
  "PharmacyDispense",
  "LabTestCatalog",
  "LabOrder",
  "LabResult",
  "TariffItem",
  "InsuranceClaim",
  "CashDrawerShift",
  "TeleconsultSession",
  "OtBooking",
  "BloodUnit",
  "AmbulanceUnit",
  "AmbulanceDispatch",
  "IcuFlowsheetEntry",
  "ImmunizationRecord",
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
  "ClinicalAlertEvent",
  "TreatmentCostEstimate",
  "AssistanceApplication",
  "EmergencyTransfer",
  "RuralClinicReferral",
  "ClinicalIncident",
  "SharedHealthRecordGrant",
  "VoluntaryBloodDonor",
  "OrganReferralLog",
  "PlatformOwner",
  "PlatformSession",
  "PlatformFeaturePolicy",
  "PlatformGlobalLockdown",
  "PlatformApprovalRequest",
  "PlatformAuditEvent",
] as const;

const REQUIRED_PAYMENT_IDEMPOTENCY_INDEXES = [
  "Payment_billId_idempotencyKey_key",
  "Payment_billId_kind_idx",
] as const;

const REQUIRED_BATCH1_INDEXES = [
  "AuditLog_seq_key",
  "AuditExport_createdAt_idx",
  "AuditExport_actorUserId_createdAt_idx",
  "AuditExport_lastSeq_idx",
] as const;

const REQUIRED_CHECK_CONSTRAINTS = [
  "BillItem_quantity_positive",
  "BillItem_unit_price_nonneg",
  "BillItem_total_matches",
  "Bill_subtotal_nonneg",
  "Bill_discount_bounds",
  "Bill_tax_rate_bounds",
  "Bill_tax_nonneg",
  "Bill_grand_total_formula",
  "Bill_amount_paid_bounds",
  "Bill_balance_formula",
  "Payment_amount_positive",
  "Payment_idempotency_key_len",
  "Payment_request_hash_present",
  "Payment_refund_reason_required",
  "Discharge_override_reason_required",
  "AuditChainState_singleton",
  "AuditChainState_hash_hex",
  "AuditChainState_hwm_ge_last",
  "AuditLog_prev_hash_hex",
  "AuditLog_record_hash_hex",
  "AuditLog_hash_version_valid",
  "AuditExport_hash_version_valid",
  "AuditLog_tenant_or_anon_login",
  "Room_capacity_positive",
  "Resource_max_concurrent_positive",
  "PriorityPolicy_pct_bounds",
  "PriorityPolicy_release_bounds",
  "PriorityPolicy_consecutive_bounds",
  "PriorityPolicy_grace_bounds",
  "PriorityPolicy_guest_cap_bounds",
  "SchedTpl_weekday_bounds",
  "SchedTpl_minute_bounds",
  "SchedTpl_slot_dur_bounds",
  "SchedTpl_capacity_bounds",
  "SchedTpl_release_bounds",
  "SchedTpl_version_positive",
  "SchedExc_date_format",
  "SchedExc_minute_pair",
  "SchedExc_override_nonneg",
  "SchedExc_reason_len",
  "SlotInst_date_format",
  "SlotInst_window_valid",
  "SlotInst_quota_bounds",
  "SlotInst_booked_no_oversell",
  "SlotInst_version_positive",
  "QueueSess_date_format",
  "QueueSess_prefix_len",
  "QueueSess_counters_valid",
  "KioskDev_token_hash_hex",
  "KioskDev_code_len",
  "Appt_actor_provenance",
  "Appt_idem_hash_pair",
  "QueueTok_seq_positive",
  "QueueTok_call_count_nonneg",
  "QueueTok_access_hash_hex",
  "QueueTok_bucket_valid",
  "QueueTok_emergency_reason",
  "QueueTok_expiry_after_created",
  "Patient_no_self_merge",
  "Consult_allergy_ack_reason",
  "Allergy_substance_len",
  "Allergy_resolve_reason",
  "Vital_bp_bounds",
  "Vital_hr_bounds",
  "Vital_temp_bounds",
  "Vital_spo2_bounds",
  "Vital_rr_bounds",
  "Vital_weight_bounds",
  "Vital_height_bounds",
  "ConsultAmend_reason_len",
  "ConsultAmend_text_len",
  "MergeLog_distinct_ids",
  "MergeLog_reason_len",
  "MergeLog_activity_nonneg",
  "MergeLog_review_notes",
  "Waitlist_date_format",
  "Waitlist_offer_expiry",
  "Waitlist_expire_attempts_nonneg",
  "Waitlist_dead_letter_attempts",
  "NotifDeliv_attempts_bounds",
  "NotifDeliv_state_timestamps",
  "OtpChal_attempts_bounds",
  "OtpChal_expiry_after_created",
  "OtpChal_hash_hex",
  "OtpChal_single_terminal",
  "NotifConsent_channel_valid",
  "NotifConsent_hash_hex",
  "NotifConsent_state_timestamps",
  "MfaFactor_secret_v1",
  "MfaFactor_key_ver_pos",
  "MfaFactor_enabled_enrolled",
  "MfaRecov_hash_hex",
  "MfaRecov_single_terminal",
  "MfaChal_purpose_valid",
  "MfaChal_hash_hex",
  "MfaChal_attempts_bounds",
  "MfaChal_expiry_after_created",
  "MfaChal_single_terminal",
  "PassReset_hash_hex",
  "PassReset_attempts_bounds",
  "PassReset_expiry_after_created",
  "PassReset_single_terminal",
  "Doctor_legacy_gf_meta",
  "PractCred_reg_len",
  "PractCred_expiry_after_issue",
  "PractCred_verified_meta",
  "CareService_fee_nonneg",
  "CareService_mode_kind",
  "CareRef_fee_nonneg",
  "CareRef_exit_reason",
  "CareRef_initiated_valid",
  "CareConsent_lang_valid",
  "CareConsent_fee_nonneg",
  "CareConsent_hash_hex",
  "CareConsent_revoke_reason",
  "CarePlan_version_pos",
  "CarePlan_food_ack_reason",
  "PhysioYoga_contra_ack_reason",
  "GroupSess_max_pos",
  "GroupAtt_hash_hex",
  "MhGrant_expiry_after_grant",
  "MhGrant_just_len",
  "MhNote_sha_hex",
  "MhNote_body_len",
  "MhNote_crisis_escalation",
  "WellAssess_score_nonneg",
  "WellAssess_lang_valid",
  "CarePlanRev_notes_len",
  "PatCond_display_len",
  "PatCond_code_pair",
  "PatCond_resolved_after_onset",
  "ActMed_name_len",
  "ActMed_ended_after_started",
  "ActMed_stop_reason",
  "PatDoc_version_pos",
  "PatDoc_size_bounds",
  "PatDoc_sha256_hex",
  "PatDoc_mime_allowlist",
  "PatDoc_title_len",
  "PlatOwner_email_lower",
  "PlatOwner_sess_ver_pos",
  "PlatOwner_fail_nonneg",
  "PlatOwner_recovery_arr",
  "PlatOwner_passkey_arr",
  "PlatMfaChal_purpose_valid",
  "PlatMfaChal_hash_hex",
  "PlatMfaChal_attempts_bounds",
  "PlatMfaChal_exp_after_created",
  "PlatSess_hash_hex",
  "PlatSess_exp_after_created",
  "PlatFeat_key_format",
  "PlatFeat_version_pos",
  "PlatFeat_orgs_arr",
  "PlatFeat_roles_arr",
  "PlatFeat_prod_requires_gate",
  "PlatFeat_pilot_requires_clear_kill",
  "PlatLock_singleton",
  "PlatLock_version_pos",
  "PlatLock_reason_when_active",
  "PlatAppr_action_valid",
  "PlatAppr_no_self_approval",
  "PlatAppr_decided_fields",
  "PlatAppr_executed_fields",
  "PlatAppr_payload_obj",
  "PlatAppr_reason_len",
  "PlatAppr_exp_after_created",
  "PlatAuditChain_singleton",
  "PlatAuditChain_hwm_ge_last",
  "PlatAuditChain_hash_hex",
  "PlatAudit_details_obj",
  "PlatAudit_prev_hex",
  "PlatAudit_hash_hex",
  "PlatAudit_hash_version_valid",
] as const;

const REQUIRED_SEQUENCES = [
  "AuditLog_seq_seq",
  "PlatformAuditEvent_seq_seq",
  ...Array.from({ length: 10 }, (_, i) => `uhid_${2026 + i}_seq`),
  ...Array.from({ length: 10 }, (_, i) => `bill_${2026 + i}_seq`),
] as const;

const REQUIRED_FUNCTIONS = [
  "next_uhid_seq",
  "next_bill_seq",
  "audit_log_seal_chain",
  "audit_log_purge_sync",
  "guard_audit_chain_state",
  "prevent_append_only_mutation",
  "lookup_user_for_login",
  "load_session_user_context",
  "list_user_facilities",
  "record_anonymous_login_failure",
  "create_user_with_membership",
  "resolve_kiosk_device",
  "resolve_queue_token_by_code",
  "resolve_shared_record_grant_by_hash",
  "guard_platform_audit_chain_state",
  "platform_audit_seal_chain",
  "enforce_platform_approval_lifecycle",
  "is_active_platform_principal",
  "is_platform_owner",
  "lookup_platform_owner_by_email",
  "read_platform_session_by_hash",
  "evaluate_platform_feature_gate",
  "record_platform_anonymous_audit",
  "record_platform_owner_auth_failure",
  "create_platform_mfa_challenge",
  "reserve_platform_mfa_challenge_attempt",
  "consume_platform_mfa_challenge_totp",
  "consume_platform_mfa_challenge_recovery",
  "reserve_platform_passkey_challenge",
  "consume_platform_passkey_login",
  "platform_owner_verify_step_up_totp",
  "resolve_active_facility_by_code",
  "list_active_facility_contexts",
  "user_has_other_org_membership",
  "user_has_other_facility_membership",
  "get_user_mfa_status",
  "read_enroll_mfa_challenge",
  "create_mfa_challenge",
  "begin_mfa_enrollment",
  "get_pending_mfa_secret",
  "activate_mfa_enrollment",
  "read_mfa_challenge_material",
  "record_mfa_challenge_failure",
  "complete_mfa_challenge_totp",
  "complete_mfa_challenge_recovery",
  "get_user_mfa_secret_for_disable",
  "disable_user_mfa",
  "request_password_reset_token",
  "confirm_password_reset_token",
  "reserve_mfa_challenge_attempt",
  "invalidate_user_auth_artifacts",
] as const;

const REQUIRED_APPEND_ONLY_TRIGGERS = [
  "AuditLog:trg_audit_log_immutable",
  "AuditLog:trg_audit_log_seal_chain",
  "AuditLog:trg_audit_log_purge_sync",
  "AuditChainState:trg_audit_chain_state_guard",
  "AuditExport:trg_audit_export_immutable",
  "Consultation:trg_consultation_immutable",
  "PrescriptionItem:trg_prescription_item_immutable",
  "ConsultationAmendment:trg_consultation_amendment_immutable",
  "PatientVital:trg_patient_vital_immutable",
  "PatientMergeLog:trg_patient_merge_log_immutable",
  "Payment:trg_payment_immutable",
  "Discharge:trg_discharge_immutable",
  "QueueEvent:trg_queue_event_immutable",
  "DietaryAssessment:trg_dietaryassessment_immutable",
  "CarePlan:trg_careplan_immutable",
  "CarePlanItem:trg_careplanitem_immutable",
  "PhysioYogaAssessment:trg_physioyogaassessment_immutable",
  "MentalHealthNote:trg_mentalhealthnote_immutable",
  "WellnessAssessment:trg_wellnessassessment_immutable",
  "CarePlanReview:trg_careplanreview_immutable",
  "PatientDocument:trg_patientdocument_immutable",
  "GoodsReceipt:trg_goodsreceipt_immutable",
  "PharmacyDispense:trg_pharmacydispense_immutable",
  "LabResult:trg_labresult_immutable",
  "IcuFlowsheetEntry:trg_icuflowsheet_immutable",
  "ImmunizationRecord:trg_immunizationrecord_immutable",
  "ClinicalAlertEvent:trg_clinicalalertevent_immutable",
  "ClinicalIncident:trg_clinicalincident_immutable",
  "PlatformAuditEvent:trg_platform_audit_event_immutable",
  "PlatformAuditEvent:trg_platform_audit_event_seal_chain",
  "PlatformAuditChainState:trg_platform_audit_chain_state_guard",
  "PlatformApprovalRequest:trg_platform_approval_lifecycle",
] as const;

const APPEND_ONLY_TABLES = [
  "AuditLog",
  "AuditExport",
  "Consultation",
  "PrescriptionItem",
  "ConsultationAmendment",
  "PatientVital",
  "PatientMergeLog",
  "Payment",
  "Discharge",
  "QueueEvent",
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
  "ClinicalIncident",
  "PlatformAuditEvent",
] as const;

async function main() {
  const [indexes, checks, triggers, fks, triggerFns, seqHelpers, sequences, rlsTables, rlsPolicies, v2Cols] = await Promise.all([
    prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT "indexname"
      FROM pg_indexes
      WHERE schemaname = 'public'
    `,
    prisma.$queryRaw<Array<{ conname: string }>>`
      SELECT "conname"
      FROM pg_constraint
      WHERE contype = 'c'
    `,
    prisma.$queryRaw<Array<{ tgname: string; relname: string }>>`
      SELECT t.tgname, c.relname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal
    `,
    prisma.$queryRaw<Array<{ conname: string; confdeltype: string }>>`
      SELECT conname, confdeltype::text AS confdeltype
      FROM pg_constraint
      WHERE conname IN (
        'AuditLog_actorUserId_fkey',
        'Consultation_authoredByUserId_fkey',
        'AuditExport_actorUserId_fkey'
      )
    `,
    prisma.$queryRaw<Array<{ prosrc: string }>>`
      SELECT p.prosrc
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'prevent_audit_log_mutation'
    `,
    prisma.$queryRaw<Array<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>>`
      SELECT p.proname::text AS proname, p.prosecdef, p.proconfig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN (
          'next_uhid_seq',
          'next_bill_seq',
          'audit_log_seal_chain',
          'audit_log_purge_sync',
          'guard_audit_chain_state',
          'prevent_append_only_mutation',
          'lookup_user_for_login',
          'load_session_user_context',
          'list_user_facilities',
          'record_anonymous_login_failure',
          'create_user_with_membership',
          'resolve_kiosk_device',
          'resolve_queue_token_by_code',
          'resolve_shared_record_grant_by_hash',
          'guard_platform_audit_chain_state',
          'platform_audit_seal_chain',
          'enforce_platform_approval_lifecycle',
          'is_active_platform_principal',
          'is_platform_owner',
          'lookup_platform_owner_by_email',
          'read_platform_session_by_hash',
          'evaluate_platform_feature_gate',
          'record_platform_anonymous_audit',
          'record_platform_owner_auth_failure',
          'create_platform_mfa_challenge',
          'reserve_platform_mfa_challenge_attempt',
          'consume_platform_mfa_challenge_totp',
          'consume_platform_mfa_challenge_recovery',
          'reserve_platform_passkey_challenge',
          'consume_platform_passkey_login',
          'platform_owner_verify_step_up_totp',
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
    `,
    prisma.$queryRaw<Array<{ sequencename: string }>>`
      SELECT sequencename::text AS sequencename
      FROM pg_sequences
      WHERE schemaname = 'public'
    `,
    prisma.$queryRaw<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>>`
      SELECT c.relname::text AS relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
    `,
    prisma.$queryRaw<Array<{ tablename: string; policyname: string }>>`
      SELECT tablename::text AS tablename, policyname::text AS policyname
      FROM pg_policies
      WHERE schemaname = 'public'
    `,
    prisma.$queryRaw<Array<{ table_name: string; column_name: string }>>`
      SELECT table_name::text AS table_name, column_name::text AS column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'AuditLog' AND column_name = 'hashVersion')
          OR (table_name = 'AuditExport' AND column_name = 'hashVersion')
          OR (table_name = 'AuditChainState' AND column_name = 'highWaterSeq')
        )
    `,
  ]);

  const indexSet = new Set(indexes.map((r) => r.indexname));
  const checkSet = new Set(checks.map((r) => r.conname));
  const triggerSet = new Set(triggers.map((r) => `${r.relname}:${r.tgname}`));
  const fkMap = new Map(fks.map((r) => [r.conname, r.confdeltype]));
  const seqSet = new Set(sequences.map((r) => r.sequencename));

  for (const seq of REQUIRED_SEQUENCES) {
    if (!seqSet.has(seq)) {
      throw new Error(`MISSING POSTGRES SEQUENCE: ${seq}`);
    }
  }

  if (!triggerFns.length || !triggerFns[0].prosrc.includes("pg_has_role")) {
    throw new Error("AuditLog trigger function missing owner role verification (pg_has_role)");
  }

  const helperMap = new Map(seqHelpers.map((r) => [r.proname, r]));
  const triggerOnlyInvokerFns = new Set([
    "guard_audit_chain_state",
    "prevent_append_only_mutation",
    "guard_platform_audit_chain_state",
    "enforce_platform_approval_lifecycle",
  ]);
  for (const fnName of REQUIRED_FUNCTIONS) {
    const fn = helperMap.get(fnName);
    if (!fn) {
      throw new Error(`MISSING POSTGRES FUNCTION: ${fnName}`);
    }
    if (!triggerOnlyInvokerFns.has(fnName) && !fn.prosecdef) {
      throw new Error(`Sequence helper ${fnName} must be SECURITY DEFINER`);
    }
    const hasPinnedPath = (fn.proconfig ?? []).some((c) => c.startsWith("search_path=public"));
    if (!hasPinnedPath) {
      throw new Error(`Sequence helper ${fnName} missing pinned search_path`);
    }
  }

  const v2ColSet = new Set(v2Cols.map((c) => `${c.table_name}.${c.column_name}`));
  for (const requiredCol of ["AuditLog.hashVersion", "AuditExport.hashVersion", "AuditChainState.highWaterSeq"]) {
    if (!v2ColSet.has(requiredCol)) {
      throw new Error(`MISSING AUDIT V2 COLUMN: ${requiredCol}`);
    }
  }

  for (const idx of [
    ...REQUIRED_PARTIAL_INDEXES,
    ...REQUIRED_E1_INDEXES,
    ...REQUIRED_GATE3_INDEXES,
    ...REQUIRED_PAYMENT_IDEMPOTENCY_INDEXES,
    ...REQUIRED_BATCH1_INDEXES,
    ...REQUIRED_TENANT_INDEXES,
  ]) {
    if (!indexSet.has(idx)) {
      throw new Error(`MISSING POSTGRES INDEX: ${idx}`);
    }
  }

  const rlsTableMap = new Map(rlsTables.map((r) => [r.relname, r]));
  const policiesByTable = new Map<string, number>();
  for (const p of rlsPolicies) {
    policiesByTable.set(p.tablename, (policiesByTable.get(p.tablename) ?? 0) + 1);
  }
  for (const tbl of REQUIRED_RLS_TABLES) {
    const row = rlsTableMap.get(tbl);
    if (!row || !row.relrowsecurity || !row.relforcerowsecurity) {
      throw new Error(
        `RLS VIOLATION on "${tbl}": relrowsecurity=${row?.relrowsecurity ?? "missing"}, relforcerowsecurity=${row?.relforcerowsecurity ?? "missing"}`
      );
    }
    if ((policiesByTable.get(tbl) ?? 0) < 1) {
      throw new Error(`RLS VIOLATION on "${tbl}": zero policies in pg_policies`);
    }
  }

  const ZERO_POLICY_RPC_ONLY_RLS_TABLES = ["PlatformMfaChallenge", "PlatformAuditChainState"] as const;
  for (const tbl of ZERO_POLICY_RPC_ONLY_RLS_TABLES) {
    const row = rlsTableMap.get(tbl);
    if (!row || !row.relrowsecurity || !row.relforcerowsecurity) {
      throw new Error(
        `RLS VIOLATION on "${tbl}": relrowsecurity=${row?.relrowsecurity ?? "missing"}, relforcerowsecurity=${row?.relforcerowsecurity ?? "missing"}`
      );
    }
    if ((policiesByTable.get(tbl) ?? 0) !== 0) {
      throw new Error(`RLS VIOLATION on "${tbl}": expected 0 policies (RPC/trigger-only), got ${policiesByTable.get(tbl)}`);
    }
  }

  // CH-16: MentalHealthNote must hold ONLY the two treating/grant policies — never a permissive tenant_iso_* policy!
  const mhPolicies = rlsPolicies
    .filter((p) => p.tablename === "MentalHealthNote")
    .map((p) => p.policyname)
    .sort();
  const expectedMhPolicies = ["mh_note_insert_treating_only", "mh_note_select_treating_or_grant"];
  if (JSON.stringify(mhPolicies) !== JSON.stringify(expectedMhPolicies)) {
    throw new Error(
      `RLS POLICY DRIFT on "MentalHealthNote": expected ${JSON.stringify(expectedMhPolicies)}, got ${JSON.stringify(mhPolicies)}`
    );
  }
  if (!checkSet.has("MhGrant_no_self_grant")) {
    throw new Error("MISSING POSTGRES CHECK CONSTRAINT: MhGrant_no_self_grant");
  }

  for (const con of REQUIRED_CHECK_CONSTRAINTS) {
    if (!checkSet.has(con)) {
      throw new Error(`MISSING POSTGRES CHECK CONSTRAINT: ${con}`);
    }
  }

  for (const trig of REQUIRED_APPEND_ONLY_TRIGGERS) {
    if (!triggerSet.has(trig)) {
      throw new Error(`MISSING POSTGRES TRIGGER: ${trig}`);
    }
  }

  const auditTriggerBodies = await prisma.$queryRaw<Array<{ proname: string; prosrc: string }>>`
    SELECT p.proname::text AS proname, p.prosrc
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('audit_log_seal_chain', 'audit_log_purge_sync')
  `;
  const sealBody = auditTriggerBodies.find((r) => r.proname === "audit_log_seal_chain")?.prosrc ?? "";
  const purgeBody = auditTriggerBodies.find((r) => r.proname === "audit_log_purge_sync")?.prosrc ?? "";
  if (!sealBody.includes("HIMSS-AUDIT-RECORD-v2") || !sealBody.includes("organizationId") || !sealBody.includes("facilityId")) {
    throw new Error("audit_log_seal_chain missing v2 tenant-bound preimage");
  }
  if (!purgeBody.includes("highWaterSeq") || !purgeBody.includes("AuditExport")) {
    throw new Error("audit_log_purge_sync missing highWaterSeq / exported-range protection");
  }

  if (fkMap.get("AuditLog_actorUserId_fkey") !== "n") {
    throw new Error(
      `AuditLog_actorUserId_fkey expected ON DELETE SET NULL ('n'), got '${fkMap.get("AuditLog_actorUserId_fkey") ?? "missing"}'`
    );
  }
  if (fkMap.get("Consultation_authoredByUserId_fkey") !== "n") {
    throw new Error(
      `Consultation_authoredByUserId_fkey expected ON DELETE SET NULL ('n'), got '${fkMap.get("Consultation_authoredByUserId_fkey") ?? "missing"}'`
    );
  }
  if (fkMap.get("AuditExport_actorUserId_fkey") !== "r") {
    throw new Error(
      `AuditExport_actorUserId_fkey expected ON DELETE RESTRICT ('r'), got '${fkMap.get("AuditExport_actorUserId_fkey") ?? "missing"}'`
    );
  }

  // R8: Ensure per-year sequences hold >= 1 full calendar year of provisioning headroom
  const currentYear = new Date().getUTCFullYear();
  const uhidYears = [...seqSet]
    .map((s) => /^uhid_(\d{4})_seq$/.exec(s))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => Number(m[1]));
  const billYears = [...seqSet]
    .map((s) => /^bill_(\d{4})_seq$/.exec(s))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => Number(m[1]));
  const maxUhidYear = uhidYears.length > 0 ? Math.max(...uhidYears) : 0;
  const maxBillYear = billYears.length > 0 ? Math.max(...billYears) : 0;
  if (maxUhidYear <= currentYear || maxBillYear <= currentYear) {
    throw new Error(
      `SEQUENCE WINDOW HEADROOM LOW: current UTC year=${currentYear}, max uhid year=${maxUhidYear}, max bill year=${maxBillYear}; ship an additive sequence migration with >=1 year headroom.`
    );
  }

  // R4 / Phase 17.3-B + HIC + Slice 4: Assert runtime hims_app holds zero UPDATE/DELETE/TRUNCATE on all append-only ledgers
  const appMutGrants = await prisma.$queryRaw<
    Array<{ table_name: string; privilege_type: string }>
  >`
    SELECT table_name::text AS table_name, privilege_type::text AS privilege_type
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('hims_app', 'hims_platform')
      AND table_name = ANY(${[...APPEND_ONLY_TABLES]}::text[])
      AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
  `;
  if (appMutGrants.length > 0) {
    throw new Error(
      `APPEND-ONLY VIOLATION: hims_app holds prohibited grants: ${JSON.stringify(appMutGrants)}`
    );
  }

  console.log(
    `PG_OBJECTS OK: ${REQUIRED_PARTIAL_INDEXES.length} partial unique indexes, ${REQUIRED_E1_INDEXES.length} security/identity indexes, ${REQUIRED_GATE3_INDEXES.length} Gate 3 performance indexes, ${REQUIRED_TENANT_INDEXES.length} tenant unique/composite indexes, ${REQUIRED_RLS_TABLES.length} ENABLE+FORCE RLS tables with policies, ${REQUIRED_PAYMENT_IDEMPOTENCY_INDEXES.length} payment idempotency indexes, ${REQUIRED_CHECK_CONSTRAINTS.length} CHECK constraints, ${REQUIRED_SEQUENCES.length} sequences (headroom through ${Math.min(maxUhidYear, maxBillYear)}), ${REQUIRED_FUNCTIONS.length} pinned DB functions, ${REQUIRED_APPEND_ONLY_TRIGGERS.length} immutability/chain triggers, ${APPEND_ONLY_TABLES.length} append-only grant checks, Audit v2 columns, and nullable ON DELETE SET NULL FKs verified.`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
