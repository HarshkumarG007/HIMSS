import type { UserRole } from "@/generated/prisma/client";
import { forbidden, unauthorized } from "./errors";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  doctorId?: string | null;
  organizationId?: string;
  facilityId?: string;
  departmentId?: string | null;
}

export type Permission =
  | "dashboard:read"
  | "users:manage"
  | "doctors:read"
  | "doctors:manage"
  | "patients:read"
  | "patients:write"
  | "patients:merge"
  | "allergies:write"
  | "vitals:write"
  | "appointments:read"
  | "appointments:write"
  | "appointments:status_own"
  | "schedules:read"
  | "schedules:manage"
  | "kiosks:manage"
  | "queue:read"
  | "queue:operate"
  | "queue:escalate"
  | "consultations:read"
  | "consultations:write"
  | "consultations:amend"
  | "waitlist:manage"
  | "wards:read"
  | "wards:manage"
  | "beds:status_manage"
  | "admissions:read"
  | "admissions:write"
  | "billing:read"
  | "billing:write"
  | "payments:record"
  | "payments:refund"
  | "discharge:process"
  | "discharge:override_dues"
  | "reports:read"
  | "audit:read"
  | "hic:read"
  | "hic:credentials_manage"
  | "hic:referrals_manage"
  | "hic:consent_write"
  | "hic:plans_write"
  | "hic:plans_review"
  | "hic:group_manage"
  | "hic:mental_health_read"
  | "hic:mental_health_write"
  | "hic:mh_grant_manage"
  | "hic:fhir_export"
  | "ehr:conditions_write"
  | "documents:read"
  | "documents:write"
  | "pharmacy:read"
  | "pharmacy:manage"
  | "pharmacy:dispense"
  | "lab:read"
  | "lab:order"
  | "lab:manage"
  | "lab:critical_ack"
  | "clinical:icu_write"
  | "surveillance:manage"
  | "field_drafts:write"
  | "dpdp:requests_manage"
  | "outbox:manage"
  | "ai:clinical_assist"
  | "ai:ops_assist"
  | "followups:manage"
  | "abdm:consent_manage"
  | "clinical:alerts_manage"
  | "continuity:manage"
  | "affordability:manage"
  | "emergency:transfer_manage"
  | "rural:referrals_manage"
  | "incidents:report"
  | "incidents:read"
  | "sharing:manage"
  | "coordination:registry_manage";

export const ALL_USER_ROLES = [
  "ADMIN",
  "RECEPTION",
  "DOCTOR",
  "NURSE",
  "PHARMACIST",
  "LAB_TECH",
  "BILLING_CLERK",
  "PRIVACY_OFFICER",
] as const satisfies readonly UserRole[];

/**
 * Roles that MUST NOT receive raw consultation symptoms, diagnosis, clinical notes,
 * or prescription text bodies in patient/appointment/360 DTOs.
 */
const CLINICAL_TEXT_REDACTED_ROLES = new Set<UserRole>([
  "RECEPTION",
  "BILLING_CLERK",
  "LAB_TECH",
  "PRIVACY_OFFICER",
]);

const FINANCIAL_SUMMARY_ROLES = new Set<UserRole>([
  "ADMIN",
  "RECEPTION",
  "BILLING_CLERK",
]);

export function isClinicalTextRedactedRole(role: UserRole): boolean {
  return CLINICAL_TEXT_REDACTED_ROLES.has(role);
}

export function canViewFinancialSummary(role: UserRole): boolean {
  return FINANCIAL_SUMMARY_ROLES.has(role);
}

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  ADMIN: [
    "dashboard:read",
    "users:manage",
    "doctors:read",
    "doctors:manage",
    "patients:read",
    "patients:write",
    "patients:merge",
    "allergies:write",
    "vitals:write",
    "appointments:read",
    "appointments:write",
    "appointments:status_own",
    "schedules:read",
    "schedules:manage",
    "kiosks:manage",
    "queue:read",
    "queue:operate",
    "queue:escalate",
    "consultations:read",
    "waitlist:manage",
    "wards:read",
    "wards:manage",
    "beds:status_manage",
    "admissions:read",
    "admissions:write",
    "billing:read",
    "billing:write",
    "payments:record",
    "payments:refund",
    "discharge:process",
    "discharge:override_dues",
    "reports:read",
    "audit:read",
    "hic:read",
    "hic:credentials_manage",
    "hic:referrals_manage",
    "hic:consent_write",
    "hic:group_manage",
    "hic:mh_grant_manage",
    "hic:fhir_export",
    "ehr:conditions_write",
    "documents:read",
    "documents:write",
    "pharmacy:read",
    "pharmacy:manage",
    "lab:read",
    "lab:manage",
    "surveillance:manage",
    "dpdp:requests_manage",
    "outbox:manage",
    "ai:ops_assist",
    "followups:manage",
    "abdm:consent_manage",
    "affordability:manage",
    "emergency:transfer_manage",
    "rural:referrals_manage",
    "incidents:report",
    "incidents:read",
    "sharing:manage",
    "coordination:registry_manage",
  ],
  RECEPTION: [
    "dashboard:read",
    "doctors:read",
    "patients:read",
    "patients:write",
    "vitals:write",
    "appointments:read",
    "appointments:write",
    "appointments:status_own",
    "schedules:read",
    "queue:read",
    "queue:operate",
    "waitlist:manage",
    "wards:read",
    "admissions:read",
    "admissions:write",
    "billing:read",
    "billing:write",
    "payments:record",
    "discharge:process",
    "reports:read",
    "hic:read",
    "hic:referrals_manage",
    "hic:consent_write",
    "hic:group_manage",
    "ai:ops_assist",
    "followups:manage",
    "affordability:manage",
    "emergency:transfer_manage",
    "rural:referrals_manage",
    "incidents:report",
    "sharing:manage",
  ],
  DOCTOR: [
    "dashboard:read",
    "doctors:read",
    "patients:read",
    "allergies:write",
    "vitals:write",
    "appointments:read",
    "appointments:status_own",
    "schedules:read",
    "queue:read",
    "queue:operate",
    "queue:escalate",
    "consultations:read",
    "consultations:write",
    "consultations:amend",
    "wards:read",
    "admissions:read",
    "hic:read",
    "hic:referrals_manage",
    "hic:consent_write",
    "hic:plans_write",
    "hic:plans_review",
    "hic:group_manage",
    "hic:mental_health_read",
    "hic:mental_health_write",
    "hic:mh_grant_manage",
    "hic:fhir_export",
    "ehr:conditions_write",
    "documents:read",
    "documents:write",
    "pharmacy:read",
    "lab:read",
    "lab:order",
    "lab:critical_ack",
    "clinical:icu_write",
    "surveillance:manage",
    "field_drafts:write",
    "ai:clinical_assist",
    "ai:ops_assist",
    "followups:manage",
    "abdm:consent_manage",
    "clinical:alerts_manage",
    "continuity:manage",
    "emergency:transfer_manage",
    "rural:referrals_manage",
    "incidents:report",
    "incidents:read",
    "sharing:manage",
    "coordination:registry_manage",
  ],
  NURSE: [
    "dashboard:read",
    "doctors:read",
    "patients:read",
    "allergies:write",
    "vitals:write",
    "appointments:read",
    "schedules:read",
    "queue:read",
    "queue:operate",
    "queue:escalate",
    "consultations:read",
    "wards:read",
    "beds:status_manage",
    "admissions:read",
    "pharmacy:read",
    "lab:read",
    "clinical:icu_write",
    "field_drafts:write",
    "ai:clinical_assist",
    "followups:manage",
    "clinical:alerts_manage",
    "continuity:manage",
    "emergency:transfer_manage",
    "rural:referrals_manage",
    "incidents:report",
    "incidents:read",
    "coordination:registry_manage",
  ],
  PHARMACIST: [
    "dashboard:read",
    "doctors:read",
    "patients:read",
    "consultations:read",
    "pharmacy:read",
    "pharmacy:manage",
    "pharmacy:dispense",
    "ai:clinical_assist",
    "clinical:alerts_manage",
    "incidents:report",
  ],
  LAB_TECH: [
    "dashboard:read",
    "doctors:read",
    "patients:read",
    "appointments:read",
    "admissions:read",
    "lab:read",
    "lab:manage",
    "surveillance:manage",
    "ai:clinical_assist",
    "clinical:alerts_manage",
    "incidents:report",
  ],
  BILLING_CLERK: [
    "dashboard:read",
    "doctors:read",
    "patients:read",
    "appointments:read",
    "admissions:read",
    "billing:read",
    "billing:write",
    "payments:record",
    "reports:read",
    "ai:ops_assist",
    "affordability:manage",
  ],
  // PRIVACY_OFFICER strictly governs audit logs, DPDP request tracking & break-glass oversight.
  // NEVER grant standing clinical-record, patient-chart, billing, or MentalHealthNote read rights.
  PRIVACY_OFFICER: [
    "dashboard:read",
    "audit:read",
    "hic:mh_grant_manage",
    "dpdp:requests_manage",
    "abdm:consent_manage",
  ],
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function assertAuthenticated(
  user: AuthenticatedUser | null | undefined
): AuthenticatedUser {
  if (!user || !user.active) {
    throw unauthorized("Authentication required");
  }
  return user;
}

export function assertRole(
  user: AuthenticatedUser | null | undefined,
  allowedRoles: readonly UserRole[]
): AuthenticatedUser {
  const authed = assertAuthenticated(user);
  if (!allowedRoles.includes(authed.role)) {
    throw forbidden(
      `Role ${authed.role} is not authorized to perform this action`
    );
  }
  return authed;
}

export function assertPermission(
  user: AuthenticatedUser | null | undefined,
  permission: Permission
): AuthenticatedUser {
  const authed = assertAuthenticated(user);
  if (!hasPermission(authed.role, permission)) {
    throw forbidden(
      `Role ${authed.role} lacks permission (${permission})`
    );
  }
  return authed;
}
