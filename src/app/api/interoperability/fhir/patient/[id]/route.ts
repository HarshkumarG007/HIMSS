import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError } from "@/lib/api-response";
import {
  FHIR_LEGAL_NOTICE_VALUE,
  jsonOkWithIntegrity,
} from "@/lib/document-integrity";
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
    await assertHospitalFeatureEnabled("abdm_fhir_interoperability", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    if (!isValidTenantId(id)) {
      throw badRequest("Invalid patient identifier");
    }
    const tenant = requireTenantContext(actor);

    const bundle = await withTenantTransaction(tenant, async (tx) => {
      await assertDoctorPatientCareRelationship(tx, actor, tenant, id);

      const [facility, patient, allergies, vitals, appointments, medications, labOrders, documents, conditions, immunizations, carePlans] =
        await Promise.all([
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
          tx.appointment.findMany({
            where: { patientId: id },
            select: { id: true, scheduledAt: true, status: true, department: true },
            orderBy: { scheduledAt: "desc" },
            take: 50,
          }),
          tx.activeMedication.findMany({
            where: { patientId: id },
            select: { id: true, medicationName: true, dosage: true, frequency: true, status: true },
            orderBy: { startedAt: "desc" },
            take: 50,
          }),
          tx.labOrder.findMany({
            where: { patientId: id },
            select: {
              id: true,
              status: true,
              verifiedAt: true,
              createdAt: true,
              test: { select: { code: true, name: true, loincCode: true } },
            },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
          tx.patientDocument.findMany({
            where: { patientId: id },
            select: { id: true, title: true, category: true, mimeType: true, sha256Hex: true },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
          tx.patientCondition.findMany({
            where: { patientId: id },
            select: { id: true, displayName: true, code: true, codeSystem: true, status: true },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
          tx.immunizationRecord.findMany({
            where: { patientId: id },
            select: { id: true, vaccineName: true, cvxCode: true, doseNumber: true, lotNumber: true, administeredAt: true },
            orderBy: { administeredAt: "desc" },
            take: 50,
          }),
          tx.carePlan.findMany({
            where: {
              patientId: id,
              serviceCategory: { not: "MENTAL_WELLNESS" },
            },
            select: { id: true, title: true, serviceCategory: true, reviewStatus: true },
            orderBy: { createdAt: "desc" },
            take: 25,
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
            encounterCount: appointments.length,
            medicationCount: medications.length,
            diagnosticReportCount: labOrders.length,
            documentCount: documents.length,
            conditionCount: conditions.length,
            immunizationCount: immunizations.length,
            carePlanCount: carePlans.length,
            mentalHealthNotesExcluded: true,
          },
        },
      });

      return buildFhirR4PatientBundle({
        facilityCode: facility?.code ?? tenant.facilityId,
        patient,
        allergies,
        vitals,
        encounters: appointments.map((a) => ({
          id: a.id,
          startedAt: a.scheduledAt,
          status: a.status,
          department: a.department,
        })),
        medications: medications.map((m) => ({
          id: m.id,
          name: m.medicationName,
          dosage: `${m.dosage} (${m.frequency})`,
          status: m.status,
        })),
        diagnosticReports: labOrders.map((l) => ({
          id: l.id,
          code: l.test.code,
          name: l.test.name,
          loincCode: l.test.loincCode,
          status: l.status,
          issuedAt: l.verifiedAt ?? l.createdAt,
        })),
        documents,
        conditions,
        immunizations,
        carePlans: carePlans.map((cp) => ({
          id: cp.id,
          title: cp.title,
          serviceCategory: cp.serviceCategory,
          status: cp.reviewStatus === "APPROVED" ? "ACTIVE" : cp.reviewStatus,
        })),
      });
    });

    return jsonOkWithIntegrity(
      { bundle },
      { legalNotice: FHIR_LEGAL_NOTICE_VALUE }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
