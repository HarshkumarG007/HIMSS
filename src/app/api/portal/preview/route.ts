import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok } from "@/lib/api-response";
import { withTenantRead } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/tenant";
import { isClinicalTextRedactedRole } from "@/lib/rbac";
import { badRequest, notFound } from "@/lib/errors";

export const dynamic = "force-dynamic";

/**
 * Authenticated Patient Portal Self-Service Preview (strictly single-patient, zero MentalHealthNote exposure).
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requirePermission("patients:read");
    await assertHospitalFeatureEnabled("patient_family_companion", { organizationId: user.organizationId, actorRole: user.role });
    const patientId = request.nextUrl.searchParams.get("patientId")?.trim();
    if (!patientId) throw badRequest("patientId query parameter is required");
    const tenant = requireTenantContext(user);
    const redactClinical = isClinicalTextRedactedRole(user.role);

    const data = await withTenantRead(tenant, async (tx) => {
      const patient = await tx.patient.findFirst({
        where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true, uhid: true, fullName: true, ageYears: true, gender: true },
      });
      if (!patient) return null;

      const [appointments, bills, activeMeds, labOrders] = await Promise.all([
        tx.appointment.findMany({
          where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
          select: { id: true, scheduledAt: true, status: true, doctor: { select: { name: true, department: true } } },
          orderBy: [{ scheduledAt: "desc" }],
          take: 10,
        }),
        tx.bill.findMany({
          where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
          select: { id: true, billNumber: true, grandTotalPaise: true, balancePaise: true, paymentStatus: true, createdAt: true },
          orderBy: [{ createdAt: "desc" }],
          take: 10,
        }),
        redactClinical
          ? Promise.resolve([])
          : tx.activeMedication.findMany({
              where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId, status: "ACTIVE" },
              select: { id: true, medicationName: true, dosage: true, frequency: true },
              take: 20,
            }),
        tx.labOrder.findMany({
          where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
          select: { id: true, accessionNumber: true, status: true, test: { select: { name: true, code: true } }, createdAt: true },
          orderBy: [{ createdAt: "desc" }],
          take: 10,
        }),
      ]);

      return {
        patient,
        appointments,
        bills,
        activeMedications: activeMeds,
        labOrders,
        clinicalRedacted: redactClinical,
        mentalHealthExcluded: true,
      };
    });

    if (!data) throw notFound("Patient not found");
    return ok(data);
  } catch (err) {
    return handleApiError(err);
  }
}
