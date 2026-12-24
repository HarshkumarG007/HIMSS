import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { withTenantTransaction } from "@/lib/prisma";
import { isValidTenantId, requireTenantContext } from "@/lib/tenant";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { buildFhirR4PatientBundle } from "@/lib/fhir-mapper";
import { assertDoctorPatientCareRelationship } from "@/services/clinical-safety-service";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("hic:fhir_export");
    const { id } = await context.params;
    if (!isValidTenantId(id)) {
      throw badRequest("Invalid patient identifier");
    }
    const tenant = requireTenantContext(actor);

    const bundle = await withTenantTransaction(tenant, async (tx) => {
      await assertDoctorPatientCareRelationship(tx, actor, tenant, id);

      const [facility, patient, allergies, vitals] = await Promise.all([
        tx.facility.findUnique({
          where: { id: tenant.facilityId },
          select: { code: true },
        }),
        tx.patient.findUnique({
          where: { id },
          select: {
            id: true,
            uhid: true,
            fullName: true,
            gender: true,
            dateOfBirth: true,
            phone: true,
            mergedIntoPatientId: true,
          },
        }),
        tx.patientAllergy.findMany({
          where: { patientId: id },
          select: {
            id: true,
            substance: true,
            reaction: true,
            severity: true,
            status: true,
          },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
        tx.patientVital.findMany({
          where: { patientId: id },
          select: {
            id: true,
            recordedAt: true,
            systolicMmHg: true,
            diastolicMmHg: true,
            heartRateBpm: true,
            tempCelsiusTenths: true,
            spo2Pct: true,
            respRatePerMin: true,
            weightGrams: true,
            heightCmTenths: true,
          },
          orderBy: { recordedAt: "desc" },
          take: 50,
        }),
      ]);

      if (!patient) throw notFound("Patient not found in this facility");
      if (patient.mergedIntoPatientId) {
        throw conflict(
          "Patient record has been merged; export the surviving primary patient record instead.",
          "PATIENT_MERGED",
          { primaryPatientId: patient.mergedIntoPatientId }
        );
      }

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: actor.id,
          action: "PATIENT_FHIR_R4_EXPORTED",
          entityType: "Patient",
          entityId: id,
          details: {
            allergyCount: allergies.length,
            vitalCount: vitals.length,
            mentalHealthNotesExcluded: true,
          },
        },
      });

      return buildFhirR4PatientBundle({
        facilityCode: facility?.code ?? tenant.facilityId,
        patient,
        allergies,
        vitals,
      });
    });

    return ok({ bundle });
  } catch (error) {
    return handleApiError(error);
  }
}
