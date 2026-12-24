import { withTenantRead } from "@/lib/prisma";
import { CLINICAL_DISCLAIMER, evaluateVitalsSafety } from "@/lib/clinical-safety";
import { HIC_SAFETY_DISCLAIMER } from "@/lib/hic-safety";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

export interface UnifiedSafetyAlert {
  source: "ALLERGY" | "VITALS" | "DOCUMENTATION" | "REFERRAL_ESCALATION" | "CARE_PLAN_REVIEW";
  severity: "CRITICAL" | "WARNING";
  code: string;
  message: string;
  entityId?: string;
}

/**
 * Centralized Deterministic Clinical Safety Intelligence Summary (Slice 5).
 *
 * SECURITY & SAFETY INVARIANTS:
 *  - ZERO AI/LLM clinical diagnosis or automated prescribing (CH-07 / ADR-029 / ADR-031).
 *  - Aggregates existing deterministic checks ONLY; never auto-resolves conflicts.
 *  - Enforces `consultations:read` + `DOCTOR` care-relationship check.
 *  - NEVER reads `MentalHealthNote` (confidentiality isolation / MHCA 2017).
 */
export async function getPatientSafetySummary(
  patientId: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "consultations:read");
  const tenant = requireTenantContext(verified);
  const now = new Date();
  const stalledCutoff = new Date(now.getTime() - 24 * 3_600_000);

  return withTenantRead(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);

    const [allergies, latestVital, appointmentsNeedingDocs, stalledReferrals, pendingPlans] =
      await Promise.all([
        tx.patientAllergy.findMany({
          where: {
            patientId,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            status: "ACTIVE",
          },
          select: { id: true, substance: true, severity: true },
        }),
        tx.patientVital.findFirst({
          where: {
            patientId,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
          },
          orderBy: { recordedAt: "desc" },
          select: {
            id: true,
            systolicMmHg: true,
            diastolicMmHg: true,
            heartRateBpm: true,
            tempCelsiusTenths: true,
            spo2Pct: true,
            respRatePerMin: true,
          },
        }),
        tx.appointment.findMany({
          where: {
            patientId,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            status: { in: ["CHECKED_IN", "COMPLETED"] },
            OR: [
              { consultation: null },
              { consultation: { signedAt: null } },
            ],
          },
          select: { id: true, status: true, scheduledAt: true },
          take: 20,
        }),
        tx.careReferral.findMany({
          where: {
            patientId,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            status: "OPEN",
            createdAt: { lte: stalledCutoff },
          },
          select: { id: true, mode: true, careService: { select: { nameEn: true } } },
          take: 20,
        }),
        tx.carePlan.findMany({
          where: {
            patientId,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            reviewStatus: "PENDING_PHYSICIAN_REVIEW",
          },
          select: { id: true, title: true, serviceCategory: true },
          take: 20,
        }),
      ]);

    const alerts: UnifiedSafetyAlert[] = [];

    for (const a of allergies) {
      if (a.severity === "SEVERE" || a.severity === "LIFE_THREATENING") {
        alerts.push({
          source: "ALLERGY",
          severity: "CRITICAL",
          code: "ACTIVE_SEVERE_ALLERGY",
          message: `Active ${a.severity} allergy documented: ${a.substance}`,
          entityId: a.id,
        });
      }
    }

    if (latestVital) {
      const vitalEval = evaluateVitalsSafety({
        systolicMmHg: latestVital.systolicMmHg,
        diastolicMmHg: latestVital.diastolicMmHg,
        heartRateBpm: latestVital.heartRateBpm,
        tempCelsiusTenths: latestVital.tempCelsiusTenths,
        spo2Pct: latestVital.spo2Pct,
        respRatePerMin: latestVital.respRatePerMin,
      });
      for (const va of vitalEval.alerts) {
        alerts.push({
          source: "VITALS",
          severity: va.level,
          code: va.code,
          message: va.message,
          entityId: latestVital.id,
        });
      }
    }

    for (const appt of appointmentsNeedingDocs) {
      alerts.push({
        source: "DOCUMENTATION",
        severity: "WARNING",
        code: "MISSING_SIGNED_CONSULTATION",
        message: `${appt.status} appointment lacks a signed consultation note`,
        entityId: appt.id,
      });
    }

    for (const ref of stalledReferrals) {
      alerts.push({
        source: "REFERRAL_ESCALATION",
        severity: ref.mode === "REQUIRED_REVIEW" ? "CRITICAL" : "WARNING",
        code: "STALLED_CARE_REFERRAL",
        message: `Open ${ref.careService.nameEn} referral pending >24h`,
        entityId: ref.id,
      });
    }

    for (const plan of pendingPlans) {
      alerts.push({
        source: "CARE_PLAN_REVIEW",
        severity: "WARNING",
        code: "CARE_PLAN_REVIEW_PENDING",
        message: `Care plan "${plan.title}" (${plan.serviceCategory}) awaits physician review`,
        entityId: plan.id,
      });
    }

    return {
      patientId,
      evaluatedAt: now.toISOString(),
      criticalCount: alerts.filter((a) => a.severity === "CRITICAL").length,
      warningCount: alerts.filter((a) => a.severity === "WARNING").length,
      alerts,
      disclaimers: [CLINICAL_DISCLAIMER, HIC_SAFETY_DISCLAIMER],
      deferredChecks: [
        "Critical laboratory result acknowledgment SLA requires Milestone 4 (LIS)",
        "Comprehensive licensed drug-drug interaction DB not yet contracted",
      ],
    };
  });
}
