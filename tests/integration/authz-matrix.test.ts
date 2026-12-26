import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole } from "@/generated/prisma/client";
import { ALL_USER_ROLES, hasPermission, type AuthenticatedUser, type Permission } from "@/lib/rbac";

const { mockState, prismaMock } = vi.hoisted(() => {
  const mockState = {
    currentUser: null as AuthenticatedUser | null,
  };

  const chainProxy: Record<string, unknown> = new Proxy(
    {},
    {
      get: (_target, prop: string) => {
        if (prop === "$queryRaw") {
          return vi.fn(async () => [{ "?column?": 1 }]);
        }
        if (prop === "$transaction") {
          return vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(chainProxy));
        }
        return new Proxy(
          {},
          {
            get: (_m, method: string) => {
              if (method === "findMany") return vi.fn(async () => []);
              if (method === "count") return vi.fn(async () => 0);
              return vi.fn(async () => null);
            },
          }
        );
      },
    }
  );

  return { mockState, prismaMock: chainProxy };
});

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const { assertAuthenticated, assertPermission, assertRole } = await import("@/lib/rbac");
  return {
    ...actual,
    setSessionCookie: vi.fn(async () => {}),
    clearSessionCookie: vi.fn(async () => {}),
    readSessionCookieToken: vi.fn(() => (mockState.currentUser ? "mock-session-token" : null)),
    verifySessionToken: vi.fn(async () =>
      mockState.currentUser
        ? {
            sub: mockState.currentUser.id,
            role: mockState.currentUser.role,
            name: mockState.currentUser.name,
            ver: 1,
            orgId: mockState.currentUser.organizationId ?? "org_default",
            facId: mockState.currentUser.facilityId ?? "fac_default",
          }
        : null
    ),
    getCurrentUser: vi.fn(async () => mockState.currentUser),
    requireAuth: vi.fn(async () => assertAuthenticated(mockState.currentUser)),
    requireRole: vi.fn(async (roles) => assertRole(mockState.currentUser, roles)),
    requirePermission: vi.fn(async (permission) =>
      assertPermission(mockState.currentUser, permission)
    ),
  };
});

vi.mock("@/lib/platform-security/runtime-gate", () => ({
  assertHospitalFeatureEnabled: vi.fn(async () => {}),
}));

vi.mock("@/lib/platform-security/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform-security/auth")>();
  return {
    ...actual,
    setPlatformSessionCookie: vi.fn(async () => {}),
    clearPlatformSessionCookie: vi.fn(async () => {}),
    readPlatformSessionTokenFromCookies: vi.fn(async () => null),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTransaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock)),
  withTenantRead: vi.fn(async (_tenant: unknown, cb: (tx: unknown) => Promise<unknown>) =>
    cb(prismaMock)
  ),
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock)
  ),
  withMentalHealthTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock)
  ),
}));

import * as admissionsRoute from "@/app/api/admissions/route";
import * as admissionIdRoute from "@/app/api/admissions/[id]/route";
import * as appointmentsRoute from "@/app/api/appointments/route";
import * as appointmentIdRoute from "@/app/api/appointments/[id]/route";
import * as appointmentStatusRoute from "@/app/api/appointments/[id]/status/route";
import * as auditLogsRoute from "@/app/api/audit-logs/route";
import * as auditLogsExportRoute from "@/app/api/audit-logs/export/route";
import * as authLoginRoute from "@/app/api/auth/login/route";
import * as authLogoutRoute from "@/app/api/auth/logout/route";
import * as authMeRoute from "@/app/api/auth/me/route";
import * as authMfaStatusRoute from "@/app/api/auth/mfa/status/route";
import * as authMfaEnrollRoute from "@/app/api/auth/mfa/enroll/route";
import * as authMfaVerifyEnrollmentRoute from "@/app/api/auth/mfa/verify-enrollment/route";
import * as authMfaChallengeRoute from "@/app/api/auth/mfa/challenge/route";
import * as authMfaDisableRoute from "@/app/api/auth/mfa/disable/route";
import * as authPasswordResetRequestRoute from "@/app/api/auth/password-reset/request/route";
import * as authPasswordResetConfirmRoute from "@/app/api/auth/password-reset/confirm/route";
import * as authFacilitiesRoute from "@/app/api/auth/facilities/route";
import * as authSwitchFacilityRoute from "@/app/api/auth/switch-facility/route";
import * as schedulingDeptsRoute from "@/app/api/scheduling/departments/route";
import * as schedulingRoomsRoute from "@/app/api/scheduling/rooms/route";
import * as schedulingResourcesRoute from "@/app/api/scheduling/resources/route";
import * as schedulingPoliciesRoute from "@/app/api/scheduling/policies/route";
import * as schedulingTemplatesRoute from "@/app/api/scheduling/templates/route";
import * as schedulingTemplateIdRoute from "@/app/api/scheduling/templates/[id]/route";
import * as schedulingExceptionsRoute from "@/app/api/scheduling/exceptions/route";
import * as schedulingSlotsRoute from "@/app/api/scheduling/slots/route";
import * as schedulingSlotIdRoute from "@/app/api/scheduling/slots/[id]/route";
import * as schedulingGenerateRoute from "@/app/api/scheduling/generate/route";
import * as kiosksRoute from "@/app/api/kiosks/route";
import * as kioskRevokeRoute from "@/app/api/kiosks/[id]/revoke/route";
import * as tokensIssueRoute from "@/app/api/tokens/issue/route";
import * as tokenCheckInRoute from "@/app/api/tokens/[id]/check-in/route";
import * as tokenTransitionRoute from "@/app/api/tokens/[id]/transition/route";
import * as queueSessionsRoute from "@/app/api/queue/sessions/route";
import * as queueSessionIdRoute from "@/app/api/queue/sessions/[id]/route";
import * as queueSessionCallNextRoute from "@/app/api/queue/sessions/[id]/call-next/route";
import * as publicQueueCodeRoute from "@/app/api/public/queue/[code]/route";
import * as publicQueueCancelRoute from "@/app/api/public/queue/[code]/cancel/route";
import * as publicDisplayFacRoute from "@/app/api/public/display/[facilityCode]/route";
import * as publicSharedRedeemRoute from "@/app/api/public/shared-records/redeem/route";
import * as publicSlotsRoute from "@/app/api/public/slots/route";
import * as publicGuestOtpRoute from "@/app/api/public/guest/otp/route";
import * as publicGuestBookRoute from "@/app/api/public/guest/book/route";
import * as kioskSlotsRoute from "@/app/api/kiosk/slots/route";
import * as kioskBookRoute from "@/app/api/kiosk/book/route";
import * as kioskCheckInRoute from "@/app/api/kiosk/check-in/route";
import * as schedulingAnnouncementRoute from "@/app/api/scheduling/announcement/route";
import * as catchallRoute from "@/app/api/[...catchall]/route";
import * as bedsRoute from "@/app/api/beds/route";
import * as bedIdRoute from "@/app/api/beds/[id]/route";
import * as billsRoute from "@/app/api/bills/route";
import * as billIdRoute from "@/app/api/bills/[id]/route";
import * as billItemsRoute from "@/app/api/bills/[id]/items/route";
import * as billItemIdRoute from "@/app/api/bills/[id]/items/[itemId]/route";
import * as billPaymentsRoute from "@/app/api/bills/[id]/payments/route";
import * as billRefundsRoute from "@/app/api/bills/[id]/refunds/route";
import * as consultationsRoute from "@/app/api/consultations/route";
import * as consultationAmendmentsRoute from "@/app/api/consultations/[id]/amendments/route";
import * as dashboardRoute from "@/app/api/dashboard/route";
import * as dischargesRoute from "@/app/api/discharges/route";
import * as doctorsRoute from "@/app/api/doctors/route";
import * as doctorIdRoute from "@/app/api/doctors/[id]/route";
import * as healthRoute from "@/app/api/health/route";
import * as patientsRoute from "@/app/api/patients/route";
import * as patientMergeRoute from "@/app/api/patients/merge/route";
import * as patientUnmergeRoute from "@/app/api/patients/unmerge/route";
import * as patientIdRoute from "@/app/api/patients/[id]/route";
import * as patient360Route from "@/app/api/patients/[id]/360/route";
import * as patientAllergiesRoute from "@/app/api/patients/[id]/allergies/route";
import * as patientAllergyIdRoute from "@/app/api/patients/[id]/allergies/[allergyId]/route";
import * as patientVitalsRoute from "@/app/api/patients/[id]/vitals/route";
import * as patientConditionsRoute from "@/app/api/patients/[id]/conditions/route";
import * as patientConditionIdRoute from "@/app/api/patients/[id]/conditions/[conditionId]/route";
import * as patientMedicationsRoute from "@/app/api/patients/[id]/medications/route";
import * as patientMedicationIdRoute from "@/app/api/patients/[id]/medications/[medicationId]/route";
import * as patientDocumentsRoute from "@/app/api/patients/[id]/documents/route";
import * as patientDocumentIdRoute from "@/app/api/patients/[id]/documents/[documentId]/route";
import * as patientSafetySummaryRoute from "@/app/api/patients/[id]/safety-summary/route";
import * as reportsOverviewRoute from "@/app/api/reports/overview/route";
import * as reportsIntelligenceRoute from "@/app/api/reports/intelligence/route";
import * as usersRoute from "@/app/api/users/route";
import * as userIdRoute from "@/app/api/users/[id]/route";
import * as waitlistRoute from "@/app/api/waitlist/route";
import * as waitlistHealthRoute from "@/app/api/waitlist/health/route";
import * as waitlistOfferRoute from "@/app/api/waitlist/offer/route";
import * as waitlistExpireRoute from "@/app/api/waitlist/expire/route";
import * as waitlistAcceptRoute from "@/app/api/waitlist/[id]/accept/route";
import * as waitlistCancelRoute from "@/app/api/waitlist/[id]/cancel/route";
import * as cronWaitlistExpireRoute from "@/app/api/cron/waitlist-expire/route";
import * as notificationsConsentRoute from "@/app/api/notifications/consent/route";
import * as wardsRoute from "@/app/api/wards/route";
import * as practitionersRoute from "@/app/api/practitioners/route";
import * as hicServicesRoute from "@/app/api/hic/services/route";
import * as hicCredentialsRoute from "@/app/api/hic/credentials/route";
import * as hicCredentialIdRoute from "@/app/api/hic/credentials/[id]/route";
import * as hicReferralsRoute from "@/app/api/hic/referrals/route";
import * as hicReferralResolveRoute from "@/app/api/hic/referrals/[id]/resolve/route";
import * as hicConsentsRoute from "@/app/api/hic/consents/route";
import * as hicNutritionAssessmentsRoute from "@/app/api/hic/nutrition/assessments/route";
import * as hicNutritionPlansRoute from "@/app/api/hic/nutrition/plans/route";
import * as hicWellnessAssessmentsRoute from "@/app/api/hic/wellness/assessments/route";
import * as hicGroupSessionsRoute from "@/app/api/hic/wellness/group-sessions/route";
import * as hicGroupCheckInRoute from "@/app/api/hic/wellness/group-sessions/[id]/check-in/route";
import * as hicGroupLockRoute from "@/app/api/hic/wellness/group-sessions/[id]/lock/route";
import * as hicReviewsRoute from "@/app/api/hic/reviews/route";
import * as hicReviewsStalledRoute from "@/app/api/hic/reviews/stalled/route";
import * as hicMhNotesRoute from "@/app/api/hic/mental-health/notes/route";
import * as hicMhGrantsRoute from "@/app/api/hic/mental-health/grants/route";
import * as hicMhAssessmentsRoute from "@/app/api/hic/mental-health/assessments/route";
import * as fhirPatientRoute from "@/app/api/interoperability/fhir/patient/[id]/route";
import * as pharmacyCatalogRoute from "@/app/api/pharmacy/catalog/route";
import * as pharmacyBatchesRoute from "@/app/api/pharmacy/batches/route";
import * as pharmacyBatchRecallRoute from "@/app/api/pharmacy/batches/[id]/recall/route";
import * as aiSoapDraftRoute from "@/app/api/ai/soap-draft/route";
import * as aiCodeAssistRoute from "@/app/api/ai/code-assist/route";
import * as aiHandoutRoute from "@/app/api/ai/handout/route";
import * as aiEarlyWarningRoute from "@/app/api/ai/early-warning/route";
import * as aiSafetyBriefRoute from "@/app/api/ai/safety-brief/route";
import * as aiOpsForecastRoute from "@/app/api/ai/ops-forecast/route";
import * as aiOpsQueryRoute from "@/app/api/ai/ops-query/route";
import * as aiDraftsRoute from "@/app/api/ai/drafts/route";
import * as aiDraftReviewRoute from "@/app/api/ai/drafts/[id]/review/route";
import * as patientJourneyRoute from "@/app/api/patients/[id]/journey/route";
import * as followUpsRoute from "@/app/api/follow-ups/route";
import * as followUpTransitionRoute from "@/app/api/follow-ups/[id]/transition/route";
import * as abdmConsentsRoute from "@/app/api/interoperability/abdm-consents/route";
import * as abdmConsentRevokeRoute from "@/app/api/interoperability/abdm-consents/[id]/revoke/route";
import * as clinicalAlertsRoute from "@/app/api/clinical/alerts/route";
import * as clinicalAlertAckRoute from "@/app/api/clinical/alerts/[id]/acknowledge/route";
import * as clinicalAlertEscalateRoute from "@/app/api/clinical/alerts/[id]/escalate/route";
import * as patientMedRecRoute from "@/app/api/patients/[id]/med-reconciliation/route";
import * as continuityOutcomesRoute from "@/app/api/continuity/outcomes/route";
import * as continuityScorecardRoute from "@/app/api/continuity/scorecard/route";
import * as billingEstimateRoute from "@/app/api/billing/estimate/route";
import * as schemeScreenRoute from "@/app/api/affordability/scheme-screen/route";
import * as billingAssistanceRoute from "@/app/api/billing/assistance/route";
import * as billingAssistanceTransitionRoute from "@/app/api/billing/assistance/[id]/transition/route";
import * as pharmacyAffordabilityRoute from "@/app/api/pharmacy/affordability/route";
import * as opsEmergencyTransfersRoute from "@/app/api/ops/emergency-transfers/route";
import * as opsEmergencyTransferStatusRoute from "@/app/api/ops/emergency-transfers/[id]/status/route";
import * as operationsActionBoardRoute from "@/app/api/operations/action-board/route";
import * as ruralReferralsRoute from "@/app/api/rural/referrals/route";
import * as ruralReferralStatusRoute from "@/app/api/rural/referrals/[id]/status/route";
import * as clinicalIncidentsRoute from "@/app/api/clinical-safety/incidents/route";
import * as recordShareRoute from "@/app/api/health-records/share/route";
import * as recordShareIdRoute from "@/app/api/health-records/share/[id]/route";
import * as bloodDonorsRoute from "@/app/api/ops/blood-donors/route";
import * as organReferralsRoute from "@/app/api/ops/organ-referrals/route";
import * as pharmacyPoRoute from "@/app/api/pharmacy/purchase-orders/route";
import * as pharmacyPoReceiveRoute from "@/app/api/pharmacy/purchase-orders/[id]/receive/route";
import * as pharmacyDispensesRoute from "@/app/api/pharmacy/dispenses/route";
import * as labTestsRoute from "@/app/api/lab/tests/route";
import * as labOrdersRoute from "@/app/api/lab/orders/route";
import * as labOrderStatusRoute from "@/app/api/lab/orders/[id]/status/route";
import * as labOrderResultsRoute from "@/app/api/lab/orders/[id]/results/route";
import * as labOrderAckCriticalRoute from "@/app/api/lab/orders/[id]/ack-critical/route";
import * as billingTariffsRoute from "@/app/api/billing/tariffs/route";
import * as billingClaimsRoute from "@/app/api/billing/claims/route";
import * as billingClaimTransitionRoute from "@/app/api/billing/claims/[id]/transition/route";
import * as billingCashShiftsRoute from "@/app/api/billing/cash-shifts/route";
import * as billingCashShiftCloseRoute from "@/app/api/billing/cash-shifts/[id]/close/route";
import * as telemedicineSessionsRoute from "@/app/api/telemedicine/sessions/route";
import * as telemedicineSessionTransitionRoute from "@/app/api/telemedicine/sessions/[id]/transition/route";
import * as portalPreviewRoute from "@/app/api/portal/preview/route";
import * as opsOtRoute from "@/app/api/ops/ot/route";
import * as opsBloodBankRoute from "@/app/api/ops/blood-bank/route";
import * as opsBloodBankIssueRoute from "@/app/api/ops/blood-bank/[id]/issue/route";
import * as opsAmbulancesRoute from "@/app/api/ops/ambulances/route";
import * as opsAmbulanceDispatchRoute from "@/app/api/ops/ambulances/dispatch/route";
import * as clinicalIcuRoute from "@/app/api/clinical/icu-flowsheets/route";
import * as clinicalImmunRoute from "@/app/api/clinical/immunizations/route";
import * as clinicalSurvRoute from "@/app/api/clinical/surveillance/route";
import * as fieldDraftsRoute from "@/app/api/field-drafts/route";
import * as fieldDraftResolveRoute from "@/app/api/field-drafts/[id]/resolve/route";
import * as privacyRequestsRoute from "@/app/api/privacy/requests/route";
import * as privacyRequestTransitionRoute from "@/app/api/privacy/requests/[id]/transition/route";
import * as hicBreakGlassRoute from "@/app/api/hic/mental-health/break-glass/route";
import * as hicBreakGlassDecideRoute from "@/app/api/hic/mental-health/break-glass/[id]/decide/route";
import * as interopOutboxRoute from "@/app/api/interoperability/outbox/route";
import * as codesSearchRoute from "@/app/api/codes/search/route";
import * as metricsRoute from "@/app/api/metrics/route";
import * as openapiRoute from "@/app/api/openapi/route";
import * as platformAuthLoginRoute from "@/app/api/platform/auth/login/route";
import * as platformAuthMfaVerifyRoute from "@/app/api/platform/auth/mfa/verify/route";
import * as platformAuthPasskeyChallengeRoute from "@/app/api/platform/auth/passkey/challenge/route";
import * as platformAuthPasskeyVerifyRoute from "@/app/api/platform/auth/passkey/verify/route";
import * as platformAuthLogoutRoute from "@/app/api/platform/auth/logout/route";
import * as platformAuthMeRoute from "@/app/api/platform/auth/me/route";
import * as platformAuthStepUpRoute from "@/app/api/platform/auth/step-up/route";
import * as platformOverviewRoute from "@/app/api/platform/overview/route";
import * as platformFeatureKeyRoute from "@/app/api/platform/features/[key]/route";
import * as platformLockdownRoute from "@/app/api/platform/lockdown/route";
import * as platformApprovalsRoute from "@/app/api/platform/approvals/route";
import * as platformApprovalDecideRoute from "@/app/api/platform/approvals/[id]/decide/route";
import * as platformApprovalExecuteRoute from "@/app/api/platform/approvals/[id]/execute/route";
import * as platformSessionIdRoute from "@/app/api/platform/sessions/[id]/route";
import * as platformShowcaseRoute from "@/app/api/platform/showcase/route";
import * as platformShowcaseKeyRoute from "@/app/api/platform/showcase/[key]/route";
import * as platformGateCheckRoute from "@/app/api/platform/gate-check/route";

type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type RouteHandler = (...args: never[]) => Promise<Response>;

interface RouteMatrixSpec {
  file: string;
  method: HttpMethod;
  access: "PUBLIC" | "KIOSK_DEVICE" | "CRON_SECRET" | "PLATFORM_AUTH" | "AUTH" | Permission;
  call: () => Promise<Response>;
}

function makeReq(urlPath: string, method: HttpMethod, body?: unknown) {
  return new NextRequest(new URL(urlPath, "http://localhost:3000"), {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const idCtx = () => ({ params: Promise.resolve({ id: "test_id" }) });
const allergyIdCtx = () => ({
  params: Promise.resolve({ id: "patient_id", allergyId: "allergy_id" }),
});
const billItemCtx = () => ({
  params: Promise.resolve({ id: "bill_id", itemId: "item_id" }),
});

const ROUTE_AUTHZ_MATRIX: RouteMatrixSpec[] = [
  { file: "[...catchall]/route.ts", method: "GET", access: "PUBLIC", call: () => catchallRoute.GET() },
  { file: "[...catchall]/route.ts", method: "POST", access: "PUBLIC", call: () => catchallRoute.POST() },
  { file: "[...catchall]/route.ts", method: "PUT", access: "PUBLIC", call: () => catchallRoute.PUT() },
  { file: "[...catchall]/route.ts", method: "PATCH", access: "PUBLIC", call: () => catchallRoute.PATCH() },
  { file: "[...catchall]/route.ts", method: "DELETE", access: "PUBLIC", call: () => catchallRoute.DELETE() },
  { file: "admissions/route.ts", method: "GET", access: "admissions:read", call: () => admissionsRoute.GET(makeReq("/api/admissions", "GET")) },
  { file: "admissions/route.ts", method: "POST", access: "admissions:write", call: () => admissionsRoute.POST(makeReq("/api/admissions", "POST", {})) },
  { file: "admissions/[id]/route.ts", method: "GET", access: "admissions:read", call: () => admissionIdRoute.GET(makeReq("/api/admissions/test_id", "GET"), idCtx()) },
  { file: "appointments/route.ts", method: "GET", access: "appointments:read", call: () => appointmentsRoute.GET(makeReq("/api/appointments", "GET")) },
  { file: "appointments/route.ts", method: "POST", access: "appointments:write", call: () => appointmentsRoute.POST(makeReq("/api/appointments", "POST", {})) },
  { file: "appointments/[id]/route.ts", method: "GET", access: "appointments:read", call: () => appointmentIdRoute.GET(makeReq("/api/appointments/test_id", "GET"), idCtx()) },
  { file: "appointments/[id]/status/route.ts", method: "PATCH", access: "appointments:status_own", call: () => appointmentStatusRoute.PATCH(makeReq("/api/appointments/test_id/status", "PATCH", {}), idCtx()) },
  { file: "audit-logs/route.ts", method: "GET", access: "audit:read", call: () => auditLogsRoute.GET(makeReq("/api/audit-logs", "GET")) },
  { file: "audit-logs/export/route.ts", method: "GET", access: "audit:read", call: () => auditLogsExportRoute.GET(makeReq("/api/audit-logs/export", "GET")) },
  { file: "auth/login/route.ts", method: "POST", access: "PUBLIC", call: () => authLoginRoute.POST(makeReq("/api/auth/login", "POST", {})) },
  { file: "auth/logout/route.ts", method: "POST", access: "PUBLIC", call: () => authLogoutRoute.POST() },
  { file: "auth/me/route.ts", method: "GET", access: "AUTH", call: () => authMeRoute.GET() },
  { file: "auth/mfa/status/route.ts", method: "GET", access: "AUTH", call: () => authMfaStatusRoute.GET() },
  { file: "auth/mfa/enroll/route.ts", method: "POST", access: "AUTH", call: () => authMfaEnrollRoute.POST(makeReq("/api/auth/mfa/enroll", "POST", {})) },
  { file: "auth/mfa/verify-enrollment/route.ts", method: "POST", access: "AUTH", call: () => authMfaVerifyEnrollmentRoute.POST(makeReq("/api/auth/mfa/verify-enrollment", "POST", { code: "123456" })) },
  { file: "auth/mfa/challenge/route.ts", method: "POST", access: "PUBLIC", call: () => authMfaChallengeRoute.POST(makeReq("/api/auth/mfa/challenge", "POST", {})) },
  { file: "auth/mfa/disable/route.ts", method: "POST", access: "AUTH", call: () => authMfaDisableRoute.POST(makeReq("/api/auth/mfa/disable", "POST", {})) },
  { file: "auth/password-reset/request/route.ts", method: "POST", access: "PUBLIC", call: () => authPasswordResetRequestRoute.POST(makeReq("/api/auth/password-reset/request", "POST", {})) },
  { file: "auth/password-reset/confirm/route.ts", method: "POST", access: "PUBLIC", call: () => authPasswordResetConfirmRoute.POST(makeReq("/api/auth/password-reset/confirm", "POST", {})) },
  { file: "auth/facilities/route.ts", method: "GET", access: "AUTH", call: () => authFacilitiesRoute.GET() },
  { file: "auth/switch-facility/route.ts", method: "POST", access: "AUTH", call: () => authSwitchFacilityRoute.POST(makeReq("/api/auth/switch-facility", "POST", {})) },
  { file: "scheduling/departments/route.ts", method: "GET", access: "schedules:read", call: () => schedulingDeptsRoute.GET() },
  { file: "scheduling/rooms/route.ts", method: "GET", access: "schedules:read", call: () => schedulingRoomsRoute.GET() },
  { file: "scheduling/rooms/route.ts", method: "POST", access: "schedules:manage", call: () => schedulingRoomsRoute.POST(makeReq("/api/scheduling/rooms", "POST", {})) },
  { file: "scheduling/resources/route.ts", method: "GET", access: "schedules:read", call: () => schedulingResourcesRoute.GET() },
  { file: "scheduling/resources/route.ts", method: "POST", access: "schedules:manage", call: () => schedulingResourcesRoute.POST(makeReq("/api/scheduling/resources", "POST", {})) },
  { file: "scheduling/policies/route.ts", method: "GET", access: "schedules:read", call: () => schedulingPoliciesRoute.GET() },
  { file: "scheduling/policies/route.ts", method: "POST", access: "schedules:manage", call: () => schedulingPoliciesRoute.POST(makeReq("/api/scheduling/policies", "POST", {})) },
  { file: "scheduling/templates/route.ts", method: "GET", access: "schedules:read", call: () => schedulingTemplatesRoute.GET(makeReq("/api/scheduling/templates", "GET")) },
  { file: "scheduling/templates/route.ts", method: "POST", access: "schedules:manage", call: () => schedulingTemplatesRoute.POST(makeReq("/api/scheduling/templates", "POST", {})) },
  { file: "scheduling/templates/[id]/route.ts", method: "PATCH", access: "schedules:manage", call: () => schedulingTemplateIdRoute.PATCH(makeReq("/api/scheduling/templates/test_id", "PATCH", {}), idCtx()) },
  { file: "scheduling/exceptions/route.ts", method: "GET", access: "schedules:read", call: () => schedulingExceptionsRoute.GET(makeReq("/api/scheduling/exceptions", "GET")) },
  { file: "scheduling/exceptions/route.ts", method: "POST", access: "schedules:manage", call: () => schedulingExceptionsRoute.POST(makeReq("/api/scheduling/exceptions", "POST", {})) },
  { file: "scheduling/slots/route.ts", method: "GET", access: "schedules:read", call: () => schedulingSlotsRoute.GET(makeReq("/api/scheduling/slots", "GET")) },
  { file: "scheduling/slots/[id]/route.ts", method: "PATCH", access: "schedules:manage", call: () => schedulingSlotIdRoute.PATCH(makeReq("/api/scheduling/slots/test_id", "PATCH", {}), idCtx()) },
  { file: "scheduling/generate/route.ts", method: "POST", access: "schedules:manage", call: () => schedulingGenerateRoute.POST(makeReq("/api/scheduling/generate", "POST", {})) },
  { file: "scheduling/announcement/route.ts", method: "PATCH", access: "schedules:manage", call: () => schedulingAnnouncementRoute.PATCH(makeReq("/api/scheduling/announcement", "PATCH", {})) },
  { file: "kiosk/slots/route.ts", method: "GET", access: "KIOSK_DEVICE", call: () => kioskSlotsRoute.GET(makeReq("/api/kiosk/slots", "GET")) },
  { file: "kiosk/book/route.ts", method: "POST", access: "KIOSK_DEVICE", call: () => kioskBookRoute.POST(makeReq("/api/kiosk/book", "POST", {})) },
  { file: "kiosk/check-in/route.ts", method: "POST", access: "KIOSK_DEVICE", call: () => kioskCheckInRoute.POST(makeReq("/api/kiosk/check-in", "POST", {})) },
  { file: "kiosks/route.ts", method: "GET", access: "schedules:read", call: () => kiosksRoute.GET() },
  { file: "kiosks/route.ts", method: "POST", access: "kiosks:manage", call: () => kiosksRoute.POST(makeReq("/api/kiosks", "POST", {})) },
  { file: "kiosks/[id]/revoke/route.ts", method: "POST", access: "kiosks:manage", call: () => kioskRevokeRoute.POST(makeReq("/api/kiosks/test_id/revoke", "POST"), idCtx()) },
  { file: "tokens/issue/route.ts", method: "POST", access: "appointments:write", call: () => tokensIssueRoute.POST(makeReq("/api/tokens/issue", "POST", {})) },
  { file: "tokens/[id]/check-in/route.ts", method: "POST", access: "queue:operate", call: () => tokenCheckInRoute.POST(makeReq("/api/tokens/test_id/check-in", "POST"), idCtx()) },
  { file: "tokens/[id]/transition/route.ts", method: "POST", access: "queue:operate", call: () => tokenTransitionRoute.POST(makeReq("/api/tokens/test_id/transition", "POST", {}), idCtx()) },
  { file: "queue/sessions/route.ts", method: "GET", access: "queue:read", call: () => queueSessionsRoute.GET(makeReq("/api/queue/sessions", "GET")) },
  { file: "queue/sessions/[id]/route.ts", method: "GET", access: "queue:read", call: () => queueSessionIdRoute.GET(makeReq("/api/queue/sessions/test_id", "GET"), idCtx()) },
  { file: "queue/sessions/[id]/call-next/route.ts", method: "POST", access: "queue:operate", call: () => queueSessionCallNextRoute.POST(makeReq("/api/queue/sessions/test_id/call-next", "POST"), idCtx()) },
  { file: "public/queue/[code]/route.ts", method: "GET", access: "PUBLIC", call: () => publicQueueCodeRoute.GET(makeReq("/api/public/queue/abcdefghijklmnop1234", "GET"), { params: Promise.resolve({ code: "abcdefghijklmnop1234" }) }) },
  { file: "public/queue/[code]/cancel/route.ts", method: "POST", access: "PUBLIC", call: () => publicQueueCancelRoute.POST(makeReq("/api/public/queue/abcdefghijklmnop1234/cancel", "POST"), { params: Promise.resolve({ code: "abcdefghijklmnop1234" }) }) },
  { file: "public/display/[facilityCode]/route.ts", method: "GET", access: "PUBLIC", call: () => publicDisplayFacRoute.GET(makeReq("/api/public/display/MAIN", "GET"), { params: Promise.resolve({ facilityCode: "MAIN" }) }) },
  { file: "public/shared-records/redeem/route.ts", method: "POST", access: "PUBLIC", call: () => publicSharedRedeemRoute.POST(makeReq("/api/public/shared-records/redeem", "POST", { token: "invalid_short_token_value" })) },
  { file: "public/slots/route.ts", method: "GET", access: "PUBLIC", call: () => publicSlotsRoute.GET(makeReq("/api/public/slots?facilityCode=MAIN", "GET")) },
  { file: "public/guest/otp/route.ts", method: "POST", access: "PUBLIC", call: () => publicGuestOtpRoute.POST(makeReq("/api/public/guest/otp", "POST", {})) },
  { file: "public/guest/book/route.ts", method: "POST", access: "PUBLIC", call: () => publicGuestBookRoute.POST(makeReq("/api/public/guest/book", "POST", {})) },
  { file: "beds/route.ts", method: "POST", access: "wards:manage", call: () => bedsRoute.POST(makeReq("/api/beds", "POST", {})) },
  { file: "beds/[id]/route.ts", method: "PATCH", access: "beds:status_manage", call: () => bedIdRoute.PATCH(makeReq("/api/beds/test_id", "PATCH", {}), idCtx()) },
  { file: "bills/route.ts", method: "GET", access: "billing:read", call: () => billsRoute.GET(makeReq("/api/bills", "GET")) },
  { file: "bills/route.ts", method: "POST", access: "billing:write", call: () => billsRoute.POST(makeReq("/api/bills", "POST", {})) },
  { file: "bills/[id]/route.ts", method: "GET", access: "billing:read", call: () => billIdRoute.GET(makeReq("/api/bills/test_id", "GET"), idCtx()) },
  { file: "bills/[id]/route.ts", method: "PATCH", access: "billing:write", call: () => billIdRoute.PATCH(makeReq("/api/bills/test_id", "PATCH", {}), idCtx()) },
  { file: "bills/[id]/items/route.ts", method: "POST", access: "billing:write", call: () => billItemsRoute.POST(makeReq("/api/bills/test_id/items", "POST", {}), idCtx()) },
  { file: "bills/[id]/items/[itemId]/route.ts", method: "PATCH", access: "billing:write", call: () => billItemIdRoute.PATCH(makeReq("/api/bills/bill_id/items/item_id", "PATCH", {}), billItemCtx()) },
  { file: "bills/[id]/items/[itemId]/route.ts", method: "DELETE", access: "billing:write", call: () => billItemIdRoute.DELETE(makeReq("/api/bills/bill_id/items/item_id", "DELETE"), billItemCtx()) },
  { file: "bills/[id]/payments/route.ts", method: "POST", access: "payments:record", call: () => billPaymentsRoute.POST(makeReq("/api/bills/test_id/payments", "POST", {}), idCtx()) },
  { file: "bills/[id]/refunds/route.ts", method: "POST", access: "payments:refund", call: () => billRefundsRoute.POST(makeReq("/api/bills/test_id/refunds", "POST", {}), idCtx()) },
  { file: "consultations/route.ts", method: "GET", access: "consultations:read", call: () => consultationsRoute.GET(makeReq("/api/consultations", "GET")) },
  { file: "consultations/route.ts", method: "POST", access: "consultations:write", call: () => consultationsRoute.POST(makeReq("/api/consultations", "POST", {})) },
  { file: "consultations/[id]/amendments/route.ts", method: "POST", access: "consultations:amend", call: () => consultationAmendmentsRoute.POST(makeReq("/api/consultations/test_id/amendments", "POST", {}), idCtx()) },
  { file: "dashboard/route.ts", method: "GET", access: "dashboard:read", call: () => dashboardRoute.GET() },
  { file: "discharges/route.ts", method: "GET", access: "discharge:process", call: () => dischargesRoute.GET(makeReq("/api/discharges", "GET")) },
  { file: "discharges/route.ts", method: "POST", access: "discharge:process", call: () => dischargesRoute.POST(makeReq("/api/discharges", "POST", {})) },
  { file: "doctors/route.ts", method: "GET", access: "doctors:read", call: () => doctorsRoute.GET(makeReq("/api/doctors", "GET")) },
  { file: "doctors/route.ts", method: "POST", access: "doctors:manage", call: () => doctorsRoute.POST(makeReq("/api/doctors", "POST", {})) },
  { file: "doctors/[id]/route.ts", method: "PATCH", access: "doctors:manage", call: () => doctorIdRoute.PATCH(makeReq("/api/doctors/test_id", "PATCH", {}), idCtx()) },
  { file: "health/route.ts", method: "GET", access: "PUBLIC", call: () => healthRoute.GET() },
  { file: "patients/route.ts", method: "GET", access: "patients:read", call: () => patientsRoute.GET(makeReq("/api/patients", "GET")) },
  { file: "patients/route.ts", method: "POST", access: "patients:write", call: () => patientsRoute.POST(makeReq("/api/patients", "POST", {})) },
  { file: "patients/merge/route.ts", method: "POST", access: "patients:merge", call: () => patientMergeRoute.POST(makeReq("/api/patients/merge", "POST", {})) },
  { file: "patients/unmerge/route.ts", method: "POST", access: "patients:merge", call: () => patientUnmergeRoute.POST(makeReq("/api/patients/unmerge", "POST", {})) },
  { file: "patients/[id]/route.ts", method: "GET", access: "patients:read", call: () => patientIdRoute.GET(makeReq("/api/patients/test_id", "GET"), idCtx()) },
  { file: "patients/[id]/route.ts", method: "PATCH", access: "patients:write", call: () => patientIdRoute.PATCH(makeReq("/api/patients/test_id", "PATCH", {}), idCtx()) },
  { file: "patients/[id]/360/route.ts", method: "GET", access: "patients:read", call: () => patient360Route.GET(makeReq("/api/patients/test_id/360", "GET"), idCtx()) },
  { file: "patients/[id]/allergies/route.ts", method: "GET", access: "consultations:read", call: () => patientAllergiesRoute.GET(makeReq("/api/patients/test_id/allergies", "GET"), idCtx()) },
  { file: "patients/[id]/allergies/route.ts", method: "POST", access: "allergies:write", call: () => patientAllergiesRoute.POST(makeReq("/api/patients/test_id/allergies", "POST", {}), idCtx()) },
  { file: "patients/[id]/allergies/[allergyId]/route.ts", method: "PATCH", access: "allergies:write", call: () => patientAllergyIdRoute.PATCH(makeReq("/api/patients/patient_id/allergies/allergy_id", "PATCH", {}), allergyIdCtx()) },
  { file: "patients/[id]/vitals/route.ts", method: "GET", access: "patients:read", call: () => patientVitalsRoute.GET(makeReq("/api/patients/test_id/vitals", "GET"), idCtx()) },
  { file: "patients/[id]/vitals/route.ts", method: "POST", access: "vitals:write", call: () => patientVitalsRoute.POST(makeReq("/api/patients/test_id/vitals", "POST", {}), idCtx()) },
  { file: "reports/overview/route.ts", method: "GET", access: "reports:read", call: () => reportsOverviewRoute.GET(makeReq("/api/reports/overview", "GET")) },
  { file: "users/route.ts", method: "GET", access: "users:manage", call: () => usersRoute.GET(makeReq("/api/users", "GET")) },
  { file: "users/route.ts", method: "POST", access: "users:manage", call: () => usersRoute.POST(makeReq("/api/users", "POST", {})) },
  { file: "users/[id]/route.ts", method: "PATCH", access: "users:manage", call: () => userIdRoute.PATCH(makeReq("/api/users/test_id", "PATCH", {}), idCtx()) },
  { file: "waitlist/route.ts", method: "GET", access: "waitlist:manage", call: () => waitlistRoute.GET(makeReq("/api/waitlist", "GET")) },
  { file: "waitlist/route.ts", method: "POST", access: "waitlist:manage", call: () => waitlistRoute.POST(makeReq("/api/waitlist", "POST", {})) },
  { file: "waitlist/health/route.ts", method: "GET", access: "waitlist:manage", call: () => waitlistHealthRoute.GET() },
  { file: "waitlist/offer/route.ts", method: "POST", access: "waitlist:manage", call: () => waitlistOfferRoute.POST(makeReq("/api/waitlist/offer", "POST", {})) },
  { file: "waitlist/expire/route.ts", method: "POST", access: "waitlist:manage", call: () => waitlistExpireRoute.POST() },
  { file: "waitlist/[id]/accept/route.ts", method: "POST", access: "waitlist:manage", call: () => waitlistAcceptRoute.POST(makeReq("/api/waitlist/test_id/accept", "POST", {}), idCtx()) },
  { file: "waitlist/[id]/cancel/route.ts", method: "POST", access: "waitlist:manage", call: () => waitlistCancelRoute.POST(makeReq("/api/waitlist/test_id/cancel", "POST"), idCtx()) },
  { file: "cron/waitlist-expire/route.ts", method: "GET", access: "CRON_SECRET", call: () => cronWaitlistExpireRoute.GET(makeReq("/api/cron/waitlist-expire", "GET")) },
  { file: "cron/waitlist-expire/route.ts", method: "POST", access: "CRON_SECRET", call: () => cronWaitlistExpireRoute.POST(makeReq("/api/cron/waitlist-expire", "POST")) },
  { file: "notifications/consent/route.ts", method: "GET", access: "patients:write", call: () => notificationsConsentRoute.GET(makeReq("/api/notifications/consent?patientId=pat_1", "GET")) },
  { file: "notifications/consent/route.ts", method: "POST", access: "patients:write", call: () => notificationsConsentRoute.POST(makeReq("/api/notifications/consent", "POST", {})) },
  { file: "wards/route.ts", method: "GET", access: "wards:read", call: () => wardsRoute.GET(makeReq("/api/wards", "GET")) },
  { file: "wards/route.ts", method: "POST", access: "wards:manage", call: () => wardsRoute.POST(makeReq("/api/wards", "POST", {})) },
  { file: "practitioners/route.ts", method: "GET", access: "doctors:read", call: () => practitionersRoute.GET() },
  { file: "hic/services/route.ts", method: "GET", access: "hic:read", call: () => hicServicesRoute.GET() },
  { file: "hic/services/route.ts", method: "POST", access: "hic:credentials_manage", call: () => hicServicesRoute.POST(makeReq("/api/hic/services", "POST", {})) },
  { file: "hic/credentials/route.ts", method: "GET", access: "hic:read", call: () => hicCredentialsRoute.GET(makeReq("/api/hic/credentials", "GET")) },
  { file: "hic/credentials/route.ts", method: "POST", access: "hic:credentials_manage", call: () => hicCredentialsRoute.POST(makeReq("/api/hic/credentials", "POST", {})) },
  { file: "hic/credentials/[id]/route.ts", method: "PATCH", access: "hic:credentials_manage", call: () => hicCredentialIdRoute.PATCH(makeReq("/api/hic/credentials/test_id", "PATCH", {}), idCtx()) },
  { file: "hic/referrals/route.ts", method: "GET", access: "hic:read", call: () => hicReferralsRoute.GET(makeReq("/api/hic/referrals", "GET")) },
  { file: "hic/referrals/route.ts", method: "POST", access: "hic:referrals_manage", call: () => hicReferralsRoute.POST(makeReq("/api/hic/referrals", "POST", {})) },
  { file: "hic/referrals/[id]/resolve/route.ts", method: "POST", access: "hic:referrals_manage", call: () => hicReferralResolveRoute.POST(makeReq("/api/hic/referrals/test_id/resolve", "POST", {}), idCtx()) },
  { file: "hic/consents/route.ts", method: "GET", access: "hic:read", call: () => hicConsentsRoute.GET(makeReq("/api/hic/consents", "GET")) },
  { file: "hic/consents/route.ts", method: "POST", access: "hic:consent_write", call: () => hicConsentsRoute.POST(makeReq("/api/hic/consents", "POST", {})) },
  { file: "hic/nutrition/assessments/route.ts", method: "GET", access: "hic:read", call: () => hicNutritionAssessmentsRoute.GET(makeReq("/api/hic/nutrition/assessments", "GET")) },
  { file: "hic/nutrition/assessments/route.ts", method: "POST", access: "hic:plans_write", call: () => hicNutritionAssessmentsRoute.POST(makeReq("/api/hic/nutrition/assessments", "POST", {})) },
  { file: "hic/nutrition/plans/route.ts", method: "GET", access: "hic:read", call: () => hicNutritionPlansRoute.GET(makeReq("/api/hic/nutrition/plans", "GET")) },
  { file: "hic/nutrition/plans/route.ts", method: "POST", access: "hic:plans_write", call: () => hicNutritionPlansRoute.POST(makeReq("/api/hic/nutrition/plans", "POST", {})) },
  { file: "hic/wellness/assessments/route.ts", method: "GET", access: "hic:read", call: () => hicWellnessAssessmentsRoute.GET(makeReq("/api/hic/wellness/assessments", "GET")) },
  { file: "hic/wellness/assessments/route.ts", method: "POST", access: "hic:plans_write", call: () => hicWellnessAssessmentsRoute.POST(makeReq("/api/hic/wellness/assessments", "POST", {})) },
  { file: "hic/wellness/group-sessions/route.ts", method: "GET", access: "hic:read", call: () => hicGroupSessionsRoute.GET() },
  { file: "hic/wellness/group-sessions/route.ts", method: "POST", access: "hic:group_manage", call: () => hicGroupSessionsRoute.POST(makeReq("/api/hic/wellness/group-sessions", "POST", {})) },
  { file: "hic/wellness/group-sessions/[id]/check-in/route.ts", method: "POST", access: "hic:group_manage", call: () => hicGroupCheckInRoute.POST(makeReq("/api/hic/wellness/group-sessions/test_id/check-in", "POST", {}), idCtx()) },
  { file: "hic/wellness/group-sessions/[id]/lock/route.ts", method: "POST", access: "hic:group_manage", call: () => hicGroupLockRoute.POST(makeReq("/api/hic/wellness/group-sessions/test_id/lock", "POST"), idCtx()) },
  { file: "hic/reviews/route.ts", method: "GET", access: "hic:read", call: () => hicReviewsRoute.GET(makeReq("/api/hic/reviews", "GET")) },
  { file: "hic/reviews/route.ts", method: "POST", access: "hic:plans_review", call: () => hicReviewsRoute.POST(makeReq("/api/hic/reviews", "POST", {})) },
  { file: "hic/reviews/stalled/route.ts", method: "GET", access: "hic:read", call: () => hicReviewsStalledRoute.GET(makeReq("/api/hic/reviews/stalled", "GET")) },
  { file: "hic/mental-health/notes/route.ts", method: "GET", access: "hic:mental_health_read", call: () => hicMhNotesRoute.GET(makeReq("/api/hic/mental-health/notes", "GET")) },
  { file: "hic/mental-health/notes/route.ts", method: "POST", access: "hic:mental_health_write", call: () => hicMhNotesRoute.POST(makeReq("/api/hic/mental-health/notes", "POST", {})) },
  { file: "hic/mental-health/grants/route.ts", method: "GET", access: "hic:mh_grant_manage", call: () => hicMhGrantsRoute.GET(makeReq("/api/hic/mental-health/grants", "GET")) },
  { file: "hic/mental-health/grants/route.ts", method: "POST", access: "hic:mh_grant_manage", call: () => hicMhGrantsRoute.POST(makeReq("/api/hic/mental-health/grants", "POST", {})) },
  { file: "hic/mental-health/grants/route.ts", method: "PATCH", access: "hic:mh_grant_manage", call: () => hicMhGrantsRoute.PATCH(makeReq("/api/hic/mental-health/grants", "PATCH", {})) },
  { file: "hic/mental-health/assessments/route.ts", method: "GET", access: "hic:mental_health_read", call: () => hicMhAssessmentsRoute.GET(makeReq("/api/hic/mental-health/assessments", "GET")) },
  { file: "hic/mental-health/assessments/route.ts", method: "POST", access: "hic:mental_health_write", call: () => hicMhAssessmentsRoute.POST(makeReq("/api/hic/mental-health/assessments", "POST", {})) },
  { file: "interoperability/fhir/patient/[id]/route.ts", method: "GET", access: "hic:fhir_export", call: () => fhirPatientRoute.GET(makeReq("/api/interoperability/fhir/patient/test_id", "GET"), idCtx()) },
  { file: "patients/[id]/conditions/route.ts", method: "GET", access: "consultations:read", call: () => patientConditionsRoute.GET(makeReq("/api/patients/test_id/conditions", "GET"), idCtx()) },
  { file: "patients/[id]/conditions/route.ts", method: "POST", access: "ehr:conditions_write", call: () => patientConditionsRoute.POST(makeReq("/api/patients/test_id/conditions", "POST", {}), idCtx()) },
  { file: "patients/[id]/conditions/[conditionId]/route.ts", method: "PATCH", access: "ehr:conditions_write", call: () => patientConditionIdRoute.PATCH(makeReq("/api/patients/test_id/conditions/c_1", "PATCH", {}), { params: Promise.resolve({ id: "test_id", conditionId: "c_1" }) }) },
  { file: "patients/[id]/medications/route.ts", method: "GET", access: "consultations:read", call: () => patientMedicationsRoute.GET(makeReq("/api/patients/test_id/medications", "GET"), idCtx()) },
  { file: "patients/[id]/medications/route.ts", method: "POST", access: "ehr:conditions_write", call: () => patientMedicationsRoute.POST(makeReq("/api/patients/test_id/medications", "POST", {}), idCtx()) },
  { file: "patients/[id]/medications/[medicationId]/route.ts", method: "PATCH", access: "ehr:conditions_write", call: () => patientMedicationIdRoute.PATCH(makeReq("/api/patients/test_id/medications/m_1", "PATCH", {}), { params: Promise.resolve({ id: "test_id", medicationId: "m_1" }) }) },
  { file: "patients/[id]/documents/route.ts", method: "GET", access: "documents:read", call: () => patientDocumentsRoute.GET(makeReq("/api/patients/test_id/documents", "GET"), idCtx()) },
  { file: "patients/[id]/documents/route.ts", method: "POST", access: "documents:write", call: () => patientDocumentsRoute.POST(makeReq("/api/patients/test_id/documents", "POST", {}), idCtx()) },
  { file: "patients/[id]/documents/[documentId]/route.ts", method: "GET", access: "documents:read", call: () => patientDocumentIdRoute.GET(makeReq("/api/patients/test_id/documents/d_1", "GET"), { params: Promise.resolve({ id: "test_id", documentId: "d_1" }) }) },
  { file: "patients/[id]/safety-summary/route.ts", method: "GET", access: "consultations:read", call: () => patientSafetySummaryRoute.GET(makeReq("/api/patients/test_id/safety-summary", "GET"), idCtx()) },
  { file: "reports/intelligence/route.ts", method: "GET", access: "reports:read", call: () => reportsIntelligenceRoute.GET(makeReq("/api/reports/intelligence?days=30", "GET")) },
  { file: "pharmacy/catalog/route.ts", method: "GET", access: "pharmacy:read", call: () => pharmacyCatalogRoute.GET(makeReq("/api/pharmacy/catalog", "GET")) },
  { file: "pharmacy/catalog/route.ts", method: "POST", access: "pharmacy:manage", call: () => pharmacyCatalogRoute.POST(makeReq("/api/pharmacy/catalog", "POST", {})) },
  { file: "pharmacy/batches/route.ts", method: "GET", access: "pharmacy:read", call: () => pharmacyBatchesRoute.GET(makeReq("/api/pharmacy/batches", "GET")) },
  { file: "pharmacy/batches/route.ts", method: "POST", access: "pharmacy:manage", call: () => pharmacyBatchesRoute.POST(makeReq("/api/pharmacy/batches", "POST", {})) },
  { file: "pharmacy/batches/[id]/recall/route.ts", method: "POST", access: "pharmacy:manage", call: () => pharmacyBatchRecallRoute.POST(makeReq("/api/pharmacy/batches/test_id/recall", "POST", {}), idCtx()) },
  { file: "pharmacy/purchase-orders/route.ts", method: "GET", access: "pharmacy:read", call: () => pharmacyPoRoute.GET() },
  { file: "pharmacy/purchase-orders/route.ts", method: "POST", access: "pharmacy:manage", call: () => pharmacyPoRoute.POST(makeReq("/api/pharmacy/purchase-orders", "POST", {})) },
  { file: "pharmacy/purchase-orders/[id]/receive/route.ts", method: "POST", access: "pharmacy:manage", call: () => pharmacyPoReceiveRoute.POST(makeReq("/api/pharmacy/purchase-orders/test_id/receive", "POST", {}), idCtx()) },
  { file: "pharmacy/dispenses/route.ts", method: "GET", access: "pharmacy:read", call: () => pharmacyDispensesRoute.GET(makeReq("/api/pharmacy/dispenses", "GET")) },
  { file: "pharmacy/dispenses/route.ts", method: "POST", access: "pharmacy:dispense", call: () => pharmacyDispensesRoute.POST(makeReq("/api/pharmacy/dispenses", "POST", {})) },
  { file: "lab/tests/route.ts", method: "GET", access: "lab:read", call: () => labTestsRoute.GET() },
  { file: "lab/tests/route.ts", method: "POST", access: "lab:manage", call: () => labTestsRoute.POST(makeReq("/api/lab/tests", "POST", {})) },
  { file: "lab/orders/route.ts", method: "GET", access: "lab:read", call: () => labOrdersRoute.GET(makeReq("/api/lab/orders", "GET")) },
  { file: "lab/orders/route.ts", method: "POST", access: "lab:order", call: () => labOrdersRoute.POST(makeReq("/api/lab/orders", "POST", {})) },
  { file: "lab/orders/[id]/status/route.ts", method: "POST", access: "lab:manage", call: () => labOrderStatusRoute.POST(makeReq("/api/lab/orders/test_id/status", "POST", {}), idCtx()) },
  { file: "lab/orders/[id]/results/route.ts", method: "POST", access: "lab:manage", call: () => labOrderResultsRoute.POST(makeReq("/api/lab/orders/test_id/results", "POST", {}), idCtx()) },
  { file: "lab/orders/[id]/ack-critical/route.ts", method: "POST", access: "lab:critical_ack", call: () => labOrderAckCriticalRoute.POST(makeReq("/api/lab/orders/test_id/ack-critical", "POST", {}), idCtx()) },
  { file: "billing/tariffs/route.ts", method: "GET", access: "billing:read", call: () => billingTariffsRoute.GET() },
  { file: "billing/tariffs/route.ts", method: "POST", access: "billing:write", call: () => billingTariffsRoute.POST(makeReq("/api/billing/tariffs", "POST", {})) },
  { file: "billing/claims/route.ts", method: "GET", access: "billing:read", call: () => billingClaimsRoute.GET() },
  { file: "billing/claims/route.ts", method: "POST", access: "billing:write", call: () => billingClaimsRoute.POST(makeReq("/api/billing/claims", "POST", {})) },
  { file: "billing/claims/[id]/transition/route.ts", method: "POST", access: "billing:write", call: () => billingClaimTransitionRoute.POST(makeReq("/api/billing/claims/test_id/transition", "POST", {}), idCtx()) },
  { file: "billing/cash-shifts/route.ts", method: "GET", access: "billing:read", call: () => billingCashShiftsRoute.GET() },
  { file: "billing/cash-shifts/route.ts", method: "POST", access: "payments:record", call: () => billingCashShiftsRoute.POST(makeReq("/api/billing/cash-shifts", "POST", {})) },
  { file: "billing/cash-shifts/[id]/close/route.ts", method: "POST", access: "payments:record", call: () => billingCashShiftCloseRoute.POST(makeReq("/api/billing/cash-shifts/test_id/close", "POST", {}), idCtx()) },
  { file: "telemedicine/sessions/route.ts", method: "GET", access: "consultations:read", call: () => telemedicineSessionsRoute.GET() },
  { file: "telemedicine/sessions/route.ts", method: "POST", access: "appointments:write", call: () => telemedicineSessionsRoute.POST(makeReq("/api/telemedicine/sessions", "POST", {})) },
  { file: "telemedicine/sessions/[id]/transition/route.ts", method: "POST", access: "consultations:write", call: () => telemedicineSessionTransitionRoute.POST(makeReq("/api/telemedicine/sessions/test_id/transition", "POST", {}), idCtx()) },
  { file: "portal/preview/route.ts", method: "GET", access: "patients:read", call: () => portalPreviewRoute.GET(makeReq("/api/portal/preview?patientId=test_id", "GET")) },
  { file: "ops/ot/route.ts", method: "GET", access: "admissions:read", call: () => opsOtRoute.GET() },
  { file: "ops/ot/route.ts", method: "POST", access: "wards:manage", call: () => opsOtRoute.POST(makeReq("/api/ops/ot", "POST", {})) },
  { file: "ops/blood-bank/route.ts", method: "GET", access: "wards:read", call: () => opsBloodBankRoute.GET() },
  { file: "ops/blood-bank/route.ts", method: "POST", access: "wards:manage", call: () => opsBloodBankRoute.POST(makeReq("/api/ops/blood-bank", "POST", {})) },
  { file: "ops/blood-bank/[id]/issue/route.ts", method: "POST", access: "wards:manage", call: () => opsBloodBankIssueRoute.POST(makeReq("/api/ops/blood-bank/test_id/issue", "POST", {}), idCtx()) },
  { file: "ops/ambulances/route.ts", method: "GET", access: "wards:read", call: () => opsAmbulancesRoute.GET() },
  { file: "ops/ambulances/route.ts", method: "POST", access: "wards:manage", call: () => opsAmbulancesRoute.POST(makeReq("/api/ops/ambulances", "POST", {})) },
  { file: "ops/ambulances/dispatch/route.ts", method: "POST", access: "wards:manage", call: () => opsAmbulanceDispatchRoute.POST(makeReq("/api/ops/ambulances/dispatch", "POST", {})) },
  { file: "clinical/icu-flowsheets/route.ts", method: "GET", access: "admissions:read", call: () => clinicalIcuRoute.GET() },
  { file: "clinical/icu-flowsheets/route.ts", method: "POST", access: "clinical:icu_write", call: () => clinicalIcuRoute.POST(makeReq("/api/clinical/icu-flowsheets", "POST", {})) },
  { file: "clinical/immunizations/route.ts", method: "GET", access: "patients:read", call: () => clinicalImmunRoute.GET() },
  { file: "clinical/immunizations/route.ts", method: "POST", access: "clinical:icu_write", call: () => clinicalImmunRoute.POST(makeReq("/api/clinical/immunizations", "POST", {})) },
  { file: "clinical/surveillance/route.ts", method: "GET", access: "surveillance:manage", call: () => clinicalSurvRoute.GET() },
  { file: "clinical/surveillance/route.ts", method: "POST", access: "surveillance:manage", call: () => clinicalSurvRoute.POST(makeReq("/api/clinical/surveillance", "POST", {})) },
  { file: "field-drafts/route.ts", method: "GET", access: "field_drafts:write", call: () => fieldDraftsRoute.GET() },
  { file: "field-drafts/route.ts", method: "POST", access: "field_drafts:write", call: () => fieldDraftsRoute.POST(makeReq("/api/field-drafts", "POST", {})) },
  { file: "field-drafts/[id]/resolve/route.ts", method: "POST", access: "field_drafts:write", call: () => fieldDraftResolveRoute.POST(makeReq("/api/field-drafts/test_id/resolve", "POST", {}), idCtx()) },
  { file: "privacy/requests/route.ts", method: "GET", access: "dpdp:requests_manage", call: () => privacyRequestsRoute.GET() },
  { file: "privacy/requests/route.ts", method: "POST", access: "dpdp:requests_manage", call: () => privacyRequestsRoute.POST(makeReq("/api/privacy/requests", "POST", {})) },
  { file: "privacy/requests/[id]/transition/route.ts", method: "POST", access: "dpdp:requests_manage", call: () => privacyRequestTransitionRoute.POST(makeReq("/api/privacy/requests/test_id/transition", "POST", {}), idCtx()) },
  { file: "hic/mental-health/break-glass/route.ts", method: "GET", access: "hic:mh_grant_manage", call: () => hicBreakGlassRoute.GET() },
  { file: "hic/mental-health/break-glass/route.ts", method: "POST", access: "hic:mh_grant_manage", call: () => hicBreakGlassRoute.POST(makeReq("/api/hic/mental-health/break-glass", "POST", {})) },
  { file: "hic/mental-health/break-glass/[id]/decide/route.ts", method: "POST", access: "hic:mh_grant_manage", call: () => hicBreakGlassDecideRoute.POST(makeReq("/api/hic/mental-health/break-glass/test_id/decide", "POST", {}), idCtx()) },
  { file: "interoperability/outbox/route.ts", method: "GET", access: "outbox:manage", call: () => interopOutboxRoute.GET() },
  { file: "interoperability/outbox/route.ts", method: "POST", access: "outbox:manage", call: () => interopOutboxRoute.POST(makeReq("/api/interoperability/outbox", "POST", {})) },
  { file: "codes/search/route.ts", method: "GET", access: "AUTH", call: () => codesSearchRoute.GET(makeReq("/api/codes/search?type=diagnosis&q=fever", "GET")) },
  { file: "metrics/route.ts", method: "GET", access: "audit:read", call: () => metricsRoute.GET() },
  { file: "openapi/route.ts", method: "GET", access: "AUTH", call: () => openapiRoute.GET() },
  { file: "ai/soap-draft/route.ts", method: "POST", access: "ai:clinical_assist", call: () => aiSoapDraftRoute.POST(makeReq("/api/ai/soap-draft", "POST", {})) },
  { file: "ai/code-assist/route.ts", method: "POST", access: "ai:clinical_assist", call: () => aiCodeAssistRoute.POST(makeReq("/api/ai/code-assist", "POST", {})) },
  { file: "ai/handout/route.ts", method: "POST", access: "ai:clinical_assist", call: () => aiHandoutRoute.POST(makeReq("/api/ai/handout", "POST", {})) },
  { file: "ai/early-warning/route.ts", method: "POST", access: "ai:clinical_assist", call: () => aiEarlyWarningRoute.POST(makeReq("/api/ai/early-warning", "POST", {})) },
  { file: "ai/safety-brief/route.ts", method: "POST", access: "ai:clinical_assist", call: () => aiSafetyBriefRoute.POST(makeReq("/api/ai/safety-brief", "POST", {})) },
  { file: "ai/ops-forecast/route.ts", method: "GET", access: "ai:ops_assist", call: () => aiOpsForecastRoute.GET(makeReq("/api/ai/ops-forecast?days=30", "GET")) },
  { file: "ai/ops-query/route.ts", method: "POST", access: "ai:ops_assist", call: () => aiOpsQueryRoute.POST(makeReq("/api/ai/ops-query", "POST", {})) },
  { file: "ai/drafts/route.ts", method: "GET", access: "AUTH", call: () => aiDraftsRoute.GET() },
  { file: "ai/drafts/[id]/review/route.ts", method: "POST", access: "ai:clinical_assist", call: () => aiDraftReviewRoute.POST(makeReq("/api/ai/drafts/test_id/review", "POST", {}), idCtx()) },
  { file: "patients/[id]/journey/route.ts", method: "GET", access: "patients:read", call: () => patientJourneyRoute.GET(makeReq("/api/patients/test_id/journey", "GET"), idCtx()) },
  { file: "follow-ups/route.ts", method: "GET", access: "followups:manage", call: () => followUpsRoute.GET() },
  { file: "follow-ups/route.ts", method: "POST", access: "followups:manage", call: () => followUpsRoute.POST(makeReq("/api/follow-ups", "POST", {})) },
  { file: "follow-ups/[id]/transition/route.ts", method: "POST", access: "followups:manage", call: () => followUpTransitionRoute.POST(makeReq("/api/follow-ups/test_id/transition", "POST", {}), idCtx()) },
  { file: "interoperability/abdm-consents/route.ts", method: "GET", access: "abdm:consent_manage", call: () => abdmConsentsRoute.GET() },
  { file: "interoperability/abdm-consents/route.ts", method: "POST", access: "abdm:consent_manage", call: () => abdmConsentsRoute.POST(makeReq("/api/interoperability/abdm-consents", "POST", {})) },
  { file: "interoperability/abdm-consents/[id]/revoke/route.ts", method: "POST", access: "abdm:consent_manage", call: () => abdmConsentRevokeRoute.POST(makeReq("/api/interoperability/abdm-consents/test_id/revoke", "POST", {}), idCtx()) },
  { file: "clinical/alerts/route.ts", method: "GET", access: "clinical:alerts_manage", call: () => clinicalAlertsRoute.GET() },
  { file: "clinical/alerts/route.ts", method: "POST", access: "clinical:alerts_manage", call: () => clinicalAlertsRoute.POST(makeReq("/api/clinical/alerts", "POST", {})) },
  { file: "clinical/alerts/[id]/acknowledge/route.ts", method: "POST", access: "clinical:alerts_manage", call: () => clinicalAlertAckRoute.POST(makeReq("/api/clinical/alerts/test_id/acknowledge", "POST", {}), idCtx()) },
  { file: "clinical/alerts/[id]/escalate/route.ts", method: "POST", access: "clinical:alerts_manage", call: () => clinicalAlertEscalateRoute.POST(makeReq("/api/clinical/alerts/test_id/escalate", "POST", {}), idCtx()) },
  { file: "patients/[id]/med-reconciliation/route.ts", method: "GET", access: "clinical:alerts_manage", call: () => patientMedRecRoute.GET(makeReq("/api/patients/test_id/med-reconciliation", "GET"), idCtx()) },
  { file: "patients/[id]/med-reconciliation/route.ts", method: "POST", access: "clinical:alerts_manage", call: () => patientMedRecRoute.POST(makeReq("/api/patients/test_id/med-reconciliation", "POST", {}), idCtx()) },
  { file: "continuity/outcomes/route.ts", method: "GET", access: "continuity:manage", call: () => continuityOutcomesRoute.GET() },
  { file: "continuity/outcomes/route.ts", method: "POST", access: "continuity:manage", call: () => continuityOutcomesRoute.POST(makeReq("/api/continuity/outcomes", "POST", {})) },
  { file: "continuity/scorecard/route.ts", method: "GET", access: "continuity:manage", call: () => continuityScorecardRoute.GET() },
  { file: "billing/estimate/route.ts", method: "GET", access: "affordability:manage", call: () => billingEstimateRoute.GET() },
  { file: "billing/estimate/route.ts", method: "POST", access: "affordability:manage", call: () => billingEstimateRoute.POST(makeReq("/api/billing/estimate", "POST", {})) },
  { file: "affordability/scheme-screen/route.ts", method: "POST", access: "affordability:manage", call: () => schemeScreenRoute.POST(makeReq("/api/affordability/scheme-screen", "POST", {})) },
  { file: "billing/assistance/route.ts", method: "GET", access: "affordability:manage", call: () => billingAssistanceRoute.GET() },
  { file: "billing/assistance/route.ts", method: "POST", access: "affordability:manage", call: () => billingAssistanceRoute.POST(makeReq("/api/billing/assistance", "POST", {})) },
  { file: "billing/assistance/[id]/transition/route.ts", method: "POST", access: "affordability:manage", call: () => billingAssistanceTransitionRoute.POST(makeReq("/api/billing/assistance/test_id/transition", "POST", {}), idCtx()) },
  { file: "pharmacy/affordability/route.ts", method: "GET", access: "pharmacy:read", call: () => pharmacyAffordabilityRoute.GET(makeReq("/api/pharmacy/affordability?q=para", "GET")) },
  { file: "ops/emergency-transfers/route.ts", method: "GET", access: "emergency:transfer_manage", call: () => opsEmergencyTransfersRoute.GET() },
  { file: "ops/emergency-transfers/route.ts", method: "POST", access: "emergency:transfer_manage", call: () => opsEmergencyTransfersRoute.POST(makeReq("/api/ops/emergency-transfers", "POST", {})) },
  { file: "ops/emergency-transfers/[id]/status/route.ts", method: "POST", access: "emergency:transfer_manage", call: () => opsEmergencyTransferStatusRoute.POST(makeReq("/api/ops/emergency-transfers/test_id/status", "POST", {}), idCtx()) },
  { file: "operations/action-board/route.ts", method: "GET", access: "reports:read", call: () => operationsActionBoardRoute.GET() },
  { file: "rural/referrals/route.ts", method: "GET", access: "rural:referrals_manage", call: () => ruralReferralsRoute.GET() },
  { file: "rural/referrals/route.ts", method: "POST", access: "rural:referrals_manage", call: () => ruralReferralsRoute.POST(makeReq("/api/rural/referrals", "POST", {})) },
  { file: "rural/referrals/[id]/status/route.ts", method: "POST", access: "rural:referrals_manage", call: () => ruralReferralStatusRoute.POST(makeReq("/api/rural/referrals/test_id/status", "POST", {}), idCtx()) },
  { file: "clinical-safety/incidents/route.ts", method: "GET", access: "incidents:read", call: () => clinicalIncidentsRoute.GET() },
  { file: "clinical-safety/incidents/route.ts", method: "POST", access: "incidents:report", call: () => clinicalIncidentsRoute.POST(makeReq("/api/clinical-safety/incidents", "POST", {})) },
  { file: "health-records/share/route.ts", method: "GET", access: "sharing:manage", call: () => recordShareRoute.GET() },
  { file: "health-records/share/route.ts", method: "POST", access: "sharing:manage", call: () => recordShareRoute.POST(makeReq("/api/health-records/share", "POST", {})) },
  { file: "health-records/share/[id]/route.ts", method: "DELETE", access: "sharing:manage", call: () => recordShareIdRoute.DELETE(makeReq("/api/health-records/share/test_id", "DELETE", {}), idCtx()) },
  { file: "ops/blood-donors/route.ts", method: "GET", access: "coordination:registry_manage", call: () => bloodDonorsRoute.GET() },
  { file: "ops/blood-donors/route.ts", method: "POST", access: "coordination:registry_manage", call: () => bloodDonorsRoute.POST(makeReq("/api/ops/blood-donors", "POST", {})) },
  { file: "ops/organ-referrals/route.ts", method: "GET", access: "coordination:registry_manage", call: () => organReferralsRoute.GET() },
  { file: "ops/organ-referrals/route.ts", method: "POST", access: "coordination:registry_manage", call: () => organReferralsRoute.POST(makeReq("/api/ops/organ-referrals", "POST", {})) },
  { file: "platform/auth/login/route.ts", method: "POST", access: "PUBLIC", call: () => platformAuthLoginRoute.POST(makeReq("/api/platform/auth/login", "POST", {})) },
  { file: "platform/auth/mfa/verify/route.ts", method: "POST", access: "PUBLIC", call: () => platformAuthMfaVerifyRoute.POST(makeReq("/api/platform/auth/mfa/verify", "POST", {})) },
  { file: "platform/auth/passkey/challenge/route.ts", method: "POST", access: "PUBLIC", call: () => platformAuthPasskeyChallengeRoute.POST(makeReq("/api/platform/auth/passkey/challenge", "POST", {})) },
  { file: "platform/auth/passkey/verify/route.ts", method: "POST", access: "PUBLIC", call: () => platformAuthPasskeyVerifyRoute.POST(makeReq("/api/platform/auth/passkey/verify", "POST", {})) },
  { file: "platform/auth/logout/route.ts", method: "POST", access: "PUBLIC", call: () => platformAuthLogoutRoute.POST() },
  { file: "platform/auth/me/route.ts", method: "GET", access: "PLATFORM_AUTH", call: () => platformAuthMeRoute.GET() },
  { file: "platform/auth/step-up/route.ts", method: "POST", access: "PLATFORM_AUTH", call: () => platformAuthStepUpRoute.POST(makeReq("/api/platform/auth/step-up", "POST", {})) },
  { file: "platform/overview/route.ts", method: "GET", access: "PLATFORM_AUTH", call: () => platformOverviewRoute.GET() },
  { file: "platform/features/[key]/route.ts", method: "PATCH", access: "PLATFORM_AUTH", call: () => platformFeatureKeyRoute.PATCH(makeReq("/api/platform/features/digital_nursing_emar", "PATCH", {}), { params: Promise.resolve({ key: "digital_nursing_emar" }) }) },
  { file: "platform/lockdown/route.ts", method: "POST", access: "PLATFORM_AUTH", call: () => platformLockdownRoute.POST(makeReq("/api/platform/lockdown", "POST", {})) },
  { file: "platform/approvals/route.ts", method: "POST", access: "PLATFORM_AUTH", call: () => platformApprovalsRoute.POST(makeReq("/api/platform/approvals", "POST", {})) },
  { file: "platform/approvals/[id]/decide/route.ts", method: "POST", access: "PLATFORM_AUTH", call: () => platformApprovalDecideRoute.POST(makeReq("/api/platform/approvals/test_id/decide", "POST", {}), idCtx()) },
  { file: "platform/approvals/[id]/execute/route.ts", method: "POST", access: "PLATFORM_AUTH", call: () => platformApprovalExecuteRoute.POST(makeReq("/api/platform/approvals/test_id/execute", "POST"), idCtx()) },
  { file: "platform/sessions/[id]/route.ts", method: "DELETE", access: "PLATFORM_AUTH", call: () => platformSessionIdRoute.DELETE(makeReq("/api/platform/sessions/test_id", "DELETE"), idCtx()) },
  { file: "platform/showcase/route.ts", method: "GET", access: "PLATFORM_AUTH", call: () => platformShowcaseRoute.GET() },
  { file: "platform/showcase/[key]/route.ts", method: "POST", access: "PLATFORM_AUTH", call: () => platformShowcaseKeyRoute.POST(makeReq("/api/platform/showcase/emar", "POST", {}), { params: Promise.resolve({ key: "emar" }) }) },
  { file: "platform/gate-check/route.ts", method: "GET", access: "PLATFORM_AUTH", call: () => platformGateCheckRoute.GET(makeReq("/api/platform/gate-check?featureKey=digital_nursing_emar", "GET")) },
];

const ROUTE_MODULES: Record<string, Record<string, RouteHandler | unknown>> = {
  "[...catchall]/route.ts": catchallRoute,
  "admissions/route.ts": admissionsRoute,
  "admissions/[id]/route.ts": admissionIdRoute,
  "appointments/route.ts": appointmentsRoute,
  "appointments/[id]/route.ts": appointmentIdRoute,
  "appointments/[id]/status/route.ts": appointmentStatusRoute,
  "audit-logs/route.ts": auditLogsRoute,
  "audit-logs/export/route.ts": auditLogsExportRoute,
  "auth/login/route.ts": authLoginRoute,
  "auth/logout/route.ts": authLogoutRoute,
  "auth/me/route.ts": authMeRoute,
  "auth/mfa/status/route.ts": authMfaStatusRoute,
  "auth/mfa/enroll/route.ts": authMfaEnrollRoute,
  "auth/mfa/verify-enrollment/route.ts": authMfaVerifyEnrollmentRoute,
  "auth/mfa/challenge/route.ts": authMfaChallengeRoute,
  "auth/mfa/disable/route.ts": authMfaDisableRoute,
  "auth/password-reset/request/route.ts": authPasswordResetRequestRoute,
  "auth/password-reset/confirm/route.ts": authPasswordResetConfirmRoute,
  "auth/facilities/route.ts": authFacilitiesRoute,
  "auth/switch-facility/route.ts": authSwitchFacilityRoute,
  "scheduling/departments/route.ts": schedulingDeptsRoute,
  "scheduling/rooms/route.ts": schedulingRoomsRoute,
  "scheduling/resources/route.ts": schedulingResourcesRoute,
  "scheduling/policies/route.ts": schedulingPoliciesRoute,
  "scheduling/templates/route.ts": schedulingTemplatesRoute,
  "scheduling/templates/[id]/route.ts": schedulingTemplateIdRoute,
  "scheduling/exceptions/route.ts": schedulingExceptionsRoute,
  "scheduling/slots/route.ts": schedulingSlotsRoute,
  "scheduling/slots/[id]/route.ts": schedulingSlotIdRoute,
  "scheduling/generate/route.ts": schedulingGenerateRoute,
  "scheduling/announcement/route.ts": schedulingAnnouncementRoute,
  "kiosk/slots/route.ts": kioskSlotsRoute,
  "kiosk/book/route.ts": kioskBookRoute,
  "kiosk/check-in/route.ts": kioskCheckInRoute,
  "kiosks/route.ts": kiosksRoute,
  "kiosks/[id]/revoke/route.ts": kioskRevokeRoute,
  "tokens/issue/route.ts": tokensIssueRoute,
  "tokens/[id]/check-in/route.ts": tokenCheckInRoute,
  "tokens/[id]/transition/route.ts": tokenTransitionRoute,
  "queue/sessions/route.ts": queueSessionsRoute,
  "queue/sessions/[id]/route.ts": queueSessionIdRoute,
  "queue/sessions/[id]/call-next/route.ts": queueSessionCallNextRoute,
  "public/queue/[code]/route.ts": publicQueueCodeRoute,
  "public/queue/[code]/cancel/route.ts": publicQueueCancelRoute,
  "public/display/[facilityCode]/route.ts": publicDisplayFacRoute,
  "public/shared-records/redeem/route.ts": publicSharedRedeemRoute,
  "public/slots/route.ts": publicSlotsRoute,
  "public/guest/otp/route.ts": publicGuestOtpRoute,
  "public/guest/book/route.ts": publicGuestBookRoute,
  "beds/route.ts": bedsRoute,
  "beds/[id]/route.ts": bedIdRoute,
  "bills/route.ts": billsRoute,
  "bills/[id]/route.ts": billIdRoute,
  "bills/[id]/items/route.ts": billItemsRoute,
  "bills/[id]/items/[itemId]/route.ts": billItemIdRoute,
  "bills/[id]/payments/route.ts": billPaymentsRoute,
  "bills/[id]/refunds/route.ts": billRefundsRoute,
  "consultations/route.ts": consultationsRoute,
  "consultations/[id]/amendments/route.ts": consultationAmendmentsRoute,
  "dashboard/route.ts": dashboardRoute,
  "discharges/route.ts": dischargesRoute,
  "doctors/route.ts": doctorsRoute,
  "doctors/[id]/route.ts": doctorIdRoute,
  "health/route.ts": healthRoute,
  "patients/route.ts": patientsRoute,
  "patients/merge/route.ts": patientMergeRoute,
  "patients/unmerge/route.ts": patientUnmergeRoute,
  "patients/[id]/route.ts": patientIdRoute,
  "patients/[id]/360/route.ts": patient360Route,
  "patients/[id]/allergies/route.ts": patientAllergiesRoute,
  "patients/[id]/allergies/[allergyId]/route.ts": patientAllergyIdRoute,
  "patients/[id]/vitals/route.ts": patientVitalsRoute,
  "patients/[id]/conditions/route.ts": patientConditionsRoute,
  "patients/[id]/conditions/[conditionId]/route.ts": patientConditionIdRoute,
  "patients/[id]/medications/route.ts": patientMedicationsRoute,
  "patients/[id]/medications/[medicationId]/route.ts": patientMedicationIdRoute,
  "patients/[id]/documents/route.ts": patientDocumentsRoute,
  "patients/[id]/documents/[documentId]/route.ts": patientDocumentIdRoute,
  "patients/[id]/safety-summary/route.ts": patientSafetySummaryRoute,
  "reports/overview/route.ts": reportsOverviewRoute,
  "reports/intelligence/route.ts": reportsIntelligenceRoute,
  "users/route.ts": usersRoute,
  "users/[id]/route.ts": userIdRoute,
  "waitlist/route.ts": waitlistRoute,
  "waitlist/health/route.ts": waitlistHealthRoute,
  "waitlist/offer/route.ts": waitlistOfferRoute,
  "waitlist/expire/route.ts": waitlistExpireRoute,
  "waitlist/[id]/accept/route.ts": waitlistAcceptRoute,
  "waitlist/[id]/cancel/route.ts": waitlistCancelRoute,
  "cron/waitlist-expire/route.ts": cronWaitlistExpireRoute,
  "notifications/consent/route.ts": notificationsConsentRoute,
  "wards/route.ts": wardsRoute,
  "practitioners/route.ts": practitionersRoute,
  "hic/services/route.ts": hicServicesRoute,
  "hic/credentials/route.ts": hicCredentialsRoute,
  "hic/credentials/[id]/route.ts": hicCredentialIdRoute,
  "hic/referrals/route.ts": hicReferralsRoute,
  "hic/referrals/[id]/resolve/route.ts": hicReferralResolveRoute,
  "hic/consents/route.ts": hicConsentsRoute,
  "hic/nutrition/assessments/route.ts": hicNutritionAssessmentsRoute,
  "hic/nutrition/plans/route.ts": hicNutritionPlansRoute,
  "hic/wellness/assessments/route.ts": hicWellnessAssessmentsRoute,
  "hic/wellness/group-sessions/route.ts": hicGroupSessionsRoute,
  "hic/wellness/group-sessions/[id]/check-in/route.ts": hicGroupCheckInRoute,
  "hic/wellness/group-sessions/[id]/lock/route.ts": hicGroupLockRoute,
  "hic/reviews/route.ts": hicReviewsRoute,
  "hic/reviews/stalled/route.ts": hicReviewsStalledRoute,
  "hic/mental-health/notes/route.ts": hicMhNotesRoute,
  "hic/mental-health/grants/route.ts": hicMhGrantsRoute,
  "hic/mental-health/assessments/route.ts": hicMhAssessmentsRoute,
  "interoperability/fhir/patient/[id]/route.ts": fhirPatientRoute,
  "pharmacy/catalog/route.ts": pharmacyCatalogRoute,
  "pharmacy/batches/route.ts": pharmacyBatchesRoute,
  "pharmacy/batches/[id]/recall/route.ts": pharmacyBatchRecallRoute,
  "pharmacy/purchase-orders/route.ts": pharmacyPoRoute,
  "pharmacy/purchase-orders/[id]/receive/route.ts": pharmacyPoReceiveRoute,
  "pharmacy/dispenses/route.ts": pharmacyDispensesRoute,
  "lab/tests/route.ts": labTestsRoute,
  "lab/orders/route.ts": labOrdersRoute,
  "lab/orders/[id]/status/route.ts": labOrderStatusRoute,
  "lab/orders/[id]/results/route.ts": labOrderResultsRoute,
  "lab/orders/[id]/ack-critical/route.ts": labOrderAckCriticalRoute,
  "billing/tariffs/route.ts": billingTariffsRoute,
  "billing/claims/route.ts": billingClaimsRoute,
  "billing/claims/[id]/transition/route.ts": billingClaimTransitionRoute,
  "billing/cash-shifts/route.ts": billingCashShiftsRoute,
  "billing/cash-shifts/[id]/close/route.ts": billingCashShiftCloseRoute,
  "telemedicine/sessions/route.ts": telemedicineSessionsRoute,
  "telemedicine/sessions/[id]/transition/route.ts": telemedicineSessionTransitionRoute,
  "portal/preview/route.ts": portalPreviewRoute,
  "ops/ot/route.ts": opsOtRoute,
  "ops/blood-bank/route.ts": opsBloodBankRoute,
  "ops/blood-bank/[id]/issue/route.ts": opsBloodBankIssueRoute,
  "ops/ambulances/route.ts": opsAmbulancesRoute,
  "ops/ambulances/dispatch/route.ts": opsAmbulanceDispatchRoute,
  "clinical/icu-flowsheets/route.ts": clinicalIcuRoute,
  "clinical/immunizations/route.ts": clinicalImmunRoute,
  "clinical/surveillance/route.ts": clinicalSurvRoute,
  "field-drafts/route.ts": fieldDraftsRoute,
  "field-drafts/[id]/resolve/route.ts": fieldDraftResolveRoute,
  "privacy/requests/route.ts": privacyRequestsRoute,
  "privacy/requests/[id]/transition/route.ts": privacyRequestTransitionRoute,
  "hic/mental-health/break-glass/route.ts": hicBreakGlassRoute,
  "hic/mental-health/break-glass/[id]/decide/route.ts": hicBreakGlassDecideRoute,
  "interoperability/outbox/route.ts": interopOutboxRoute,
  "codes/search/route.ts": codesSearchRoute,
  "metrics/route.ts": metricsRoute,
  "openapi/route.ts": openapiRoute,
  "ai/soap-draft/route.ts": aiSoapDraftRoute,
  "ai/code-assist/route.ts": aiCodeAssistRoute,
  "ai/handout/route.ts": aiHandoutRoute,
  "ai/early-warning/route.ts": aiEarlyWarningRoute,
  "ai/safety-brief/route.ts": aiSafetyBriefRoute,
  "ai/ops-forecast/route.ts": aiOpsForecastRoute,
  "ai/ops-query/route.ts": aiOpsQueryRoute,
  "ai/drafts/route.ts": aiDraftsRoute,
  "ai/drafts/[id]/review/route.ts": aiDraftReviewRoute,
  "patients/[id]/journey/route.ts": patientJourneyRoute,
  "follow-ups/route.ts": followUpsRoute,
  "follow-ups/[id]/transition/route.ts": followUpTransitionRoute,
  "interoperability/abdm-consents/route.ts": abdmConsentsRoute,
  "interoperability/abdm-consents/[id]/revoke/route.ts": abdmConsentRevokeRoute,
  "clinical/alerts/route.ts": clinicalAlertsRoute,
  "clinical/alerts/[id]/acknowledge/route.ts": clinicalAlertAckRoute,
  "clinical/alerts/[id]/escalate/route.ts": clinicalAlertEscalateRoute,
  "patients/[id]/med-reconciliation/route.ts": patientMedRecRoute,
  "continuity/outcomes/route.ts": continuityOutcomesRoute,
  "continuity/scorecard/route.ts": continuityScorecardRoute,
  "billing/estimate/route.ts": billingEstimateRoute,
  "affordability/scheme-screen/route.ts": schemeScreenRoute,
  "billing/assistance/route.ts": billingAssistanceRoute,
  "billing/assistance/[id]/transition/route.ts": billingAssistanceTransitionRoute,
  "pharmacy/affordability/route.ts": pharmacyAffordabilityRoute,
  "ops/emergency-transfers/route.ts": opsEmergencyTransfersRoute,
  "ops/emergency-transfers/[id]/status/route.ts": opsEmergencyTransferStatusRoute,
  "operations/action-board/route.ts": operationsActionBoardRoute,
  "rural/referrals/route.ts": ruralReferralsRoute,
  "rural/referrals/[id]/status/route.ts": ruralReferralStatusRoute,
  "clinical-safety/incidents/route.ts": clinicalIncidentsRoute,
  "health-records/share/route.ts": recordShareRoute,
  "health-records/share/[id]/route.ts": recordShareIdRoute,
  "ops/blood-donors/route.ts": bloodDonorsRoute,
  "ops/organ-referrals/route.ts": organReferralsRoute,
  "platform/auth/login/route.ts": platformAuthLoginRoute,
  "platform/auth/mfa/verify/route.ts": platformAuthMfaVerifyRoute,
  "platform/auth/passkey/challenge/route.ts": platformAuthPasskeyChallengeRoute,
  "platform/auth/passkey/verify/route.ts": platformAuthPasskeyVerifyRoute,
  "platform/auth/logout/route.ts": platformAuthLogoutRoute,
  "platform/auth/me/route.ts": platformAuthMeRoute,
  "platform/auth/step-up/route.ts": platformAuthStepUpRoute,
  "platform/overview/route.ts": platformOverviewRoute,
  "platform/features/[key]/route.ts": platformFeatureKeyRoute,
  "platform/lockdown/route.ts": platformLockdownRoute,
  "platform/approvals/route.ts": platformApprovalsRoute,
  "platform/approvals/[id]/decide/route.ts": platformApprovalDecideRoute,
  "platform/approvals/[id]/execute/route.ts": platformApprovalExecuteRoute,
  "platform/sessions/[id]/route.ts": platformSessionIdRoute,
  "platform/showcase/route.ts": platformShowcaseRoute,
  "platform/showcase/[key]/route.ts": platformShowcaseKeyRoute,
  "platform/gate-check/route.ts": platformGateCheckRoute,
};

function collectRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectRouteFiles(full));
    else if (entry.name === "route.ts") out.push(full);
  }
  return out;
}

function findUnguardedRouteSources(
  routes: Array<{ rel: string; src: string }>,
  publicRoutes: Set<string>
): string[] {
  const unguarded: string[] = [];
  for (const { rel, src } of routes) {
    if (publicRoutes.has(rel)) continue;
    const blocks = src.split(/(?=export\s+async\s+function\s+(?:GET|POST|PATCH|PUT|DELETE)\b)/g);
    const handlerBlocks = blocks.filter((b) =>
      /^export\s+async\s+function\s+(?:GET|POST|PATCH|PUT|DELETE)\b/.test(b)
    );
    if (handlerBlocks.length === 0) {
      unguarded.push(rel);
      continue;
    }
    for (const block of handlerBlocks) {
      const m = /^export\s+async\s+function\s+(GET|POST|PATCH|PUT|DELETE)\b/.exec(block);
      const method = m?.[1] ?? "?";
      if (
        !block.includes("requirePermission(") &&
        !block.includes("requireRole(") &&
        !block.includes("requireAuth(") &&
        !block.includes("requireKioskDevice(") &&
        !block.includes("verifyCronAuthorization(") &&
        !block.includes("requirePlatformPrincipal(") &&
        !block.includes("requirePlatformOwner(")
      ) {
        unguarded.push(`${method} ${rel}`);
      }
    }
  }
  return unguarded;
}

const ROLE_ACTORS: Record<UserRole, AuthenticatedUser> = {
  ADMIN: {
    id: "u_adm",
    name: "Admin",
    email: "admin@hims.demo",
    role: "ADMIN",
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
  RECEPTION: {
    id: "u_rec",
    name: "Reception",
    email: "reception@hims.demo",
    role: "RECEPTION",
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
  DOCTOR: {
    id: "u_doc",
    name: "Doctor",
    email: "dr.sharma@hims.demo",
    role: "DOCTOR",
    active: true,
    doctorId: "doc_1",
    organizationId: "org_default",
    facilityId: "fac_default",
  },
  NURSE: {
    id: "u_nur",
    name: "Nurse",
    email: "nurse@example.invalid",
    role: "NURSE",
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
  PHARMACIST: {
    id: "u_phm",
    name: "Pharmacist",
    email: "pharmacist@example.invalid",
    role: "PHARMACIST",
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
  LAB_TECH: {
    id: "u_lab",
    name: "Lab Tech",
    email: "lab@example.invalid",
    role: "LAB_TECH",
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
  BILLING_CLERK: {
    id: "u_bil",
    name: "Billing Clerk",
    email: "billing@example.invalid",
    role: "BILLING_CLERK",
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
  PRIVACY_OFFICER: {
    id: "u_po",
    name: "Privacy Officer",
    email: "privacy@example.invalid",
    role: "PRIVACY_OFFICER",
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
};

describe("Step 1 — Exhaustive Route Authorization Matrix (276 HTTP handlers × Unauth / 8 Roles)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.currentUser = null;
  });

  it("maintains 100% parity between filesystem API handlers and ROUTE_AUTHZ_MATRIX, and catches deliberately unguarded routes", () => {
    const apiRoot = path.resolve(process.cwd(), "src/app/api");
    const discoveredFiles = collectRouteFiles(apiRoot)
      .map((f) => path.relative(apiRoot, f).replace(/\\/g, "/"))
      .sort();

    expect(Object.keys(ROUTE_MODULES).sort()).toEqual(discoveredFiles);

    const discoveredPairs: string[] = [];
    const httpMethods: HttpMethod[] = ["GET", "POST", "PATCH", "PUT", "DELETE"];
    for (const rel of discoveredFiles) {
      const mod = ROUTE_MODULES[rel];
      for (const method of httpMethods) {
        if (typeof mod[method] === "function") {
          discoveredPairs.push(`${method} ${rel}`);
        }
      }
    }

    const matrixPairs = ROUTE_AUTHZ_MATRIX.map((r) => `${r.method} ${r.file}`).sort();
    expect(matrixPairs).toEqual(discoveredPairs.sort());
    expect(matrixPairs).toHaveLength(276);

    const publicRoutes = new Set([
      "[...catchall]/route.ts",
      "auth/login/route.ts",
      "auth/logout/route.ts",
      "health/route.ts",
      "auth/mfa/challenge/route.ts",
      "auth/password-reset/request/route.ts",
      "auth/password-reset/confirm/route.ts",
      "public/queue/[code]/route.ts",
      "public/queue/[code]/cancel/route.ts",
      "public/display/[facilityCode]/route.ts",
      "public/shared-records/redeem/route.ts",
      "public/slots/route.ts",
      "public/guest/otp/route.ts",
      "public/guest/book/route.ts",
      "platform/auth/login/route.ts",
      "platform/auth/mfa/verify/route.ts",
      "platform/auth/passkey/challenge/route.ts",
      "platform/auth/passkey/verify/route.ts",
      "platform/auth/logout/route.ts",
    ]);
    const liveSources = discoveredFiles.map((rel) => ({
      rel,
      src: fs.readFileSync(path.join(apiRoot, rel), "utf8"),
    }));
    expect(findUnguardedRouteSources(liveSources, publicRoutes)).toEqual([]);

    // Deliberately strip requirePermission from ONE handler inside a multi-handler route file
    // to verify per-handler granularity catches single unguarded methods immediately
    const mutatedSources = liveSources.map((entry) =>
      entry.rel === "bills/route.ts"
        ? { ...entry, src: entry.src.replace(/requirePermission\([^)]+\)/, "Promise.resolve(null)") }
        : entry
    );
    expect(findUnguardedRouteSources(mutatedSources, publicRoutes)).toEqual([
      "GET bills/route.ts",
    ]);
  });

  it("enforces exact 401 unauthenticated and 403/non-403 role authorization across every protected handler", async () => {
    for (const entry of ROUTE_AUTHZ_MATRIX) {
      if (entry.access === "PUBLIC") {
        mockState.currentUser = null;
        const pubRes = await entry.call();
        expect(pubRes.status).not.toBe(401);
        expect(pubRes.status).not.toBe(403);
        continue;
      }

      if (entry.access === "KIOSK_DEVICE") {
        // Kiosk routes MUST reject missing x-kiosk-token with 401 even if a staff user session exists
        mockState.currentUser = null;
        expect((await entry.call()).status, `${entry.method} ${entry.file} must reject unauth with 401`).toBe(401);
        mockState.currentUser = ROLE_ACTORS.ADMIN;
        expect((await entry.call()).status, `${entry.method} ${entry.file} must ignore staff session and reject with 401`).toBe(401);
        continue;
      }

      if (entry.access === "CRON_SECRET") {
        const prev = process.env.CRON_SECRET;
        delete process.env.CRON_SECRET;
        mockState.currentUser = ROLE_ACTORS.ADMIN;
        expect((await entry.call()).status, `${entry.method} ${entry.file} must fail closed 503 without CRON_SECRET`).toBe(503);
        process.env.CRON_SECRET = "super-secret-cron-token-12345";
        expect((await entry.call()).status, `${entry.method} ${entry.file} must reject staff session without bearer token`).toBe(401);
        if (prev === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = prev;
        continue;
      }

      if (entry.access === "PLATFORM_AUTH") {
        // Platform Control Plane routes MUST reject unauth, inactive users, AND ALL 8 hospital roles (incl. ADMIN) with 401
        mockState.currentUser = null;
        expect((await entry.call()).status, `${entry.method} ${entry.file} must reject unauth with 401`).toBe(401);
        mockState.currentUser = { ...ROLE_ACTORS.ADMIN, active: false };
        expect((await entry.call()).status, `${entry.method} ${entry.file} must reject inactive hospital user with 401`).toBe(401);
        for (const role of ALL_USER_ROLES) {
          mockState.currentUser = ROLE_ACTORS[role];
          expect((await entry.call()).status, `${entry.method} ${entry.file} must reject hospital role ${role} with 401`).toBe(401);
        }
        continue;
      }

      // Unauthenticated -> strictly 401
      mockState.currentUser = null;
      const unauthRes = await entry.call();
      expect(
        unauthRes.status,
        `${entry.method} ${entry.file} must return 401 unauthenticated`
      ).toBe(401);

      // Inactive user -> strictly 401
      mockState.currentUser = { ...ROLE_ACTORS.ADMIN, active: false };
      const inactiveRes = await entry.call();
      expect(
        inactiveRes.status,
        `${entry.method} ${entry.file} must reject inactive users with 401`
      ).toBe(401);

      // Evaluate all 8 UserRoles against ROLE_PERMISSIONS
      for (const role of ALL_USER_ROLES) {
        mockState.currentUser = ROLE_ACTORS[role];
        const allowed =
          entry.access === "AUTH" ? true : hasPermission(role, entry.access);
        const roleRes = await entry.call();
        if (allowed) {
          expect(
            [401, 403].includes(roleRes.status),
            `${entry.method} ${entry.file} unexpectedly denied allowed role ${role} (${roleRes.status})`
          ).toBe(false);
        } else {
          expect(
            roleRes.status,
            `${entry.method} ${entry.file} must forbid ${role} with 403`
          ).toBe(403);
        }
      }
    }
  });
});
