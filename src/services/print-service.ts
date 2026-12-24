import { withTenantTransaction } from "@/lib/prisma";
import { notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { computeDocumentSnapshotDigest, splitTaxPaise } from "@/lib/print-document";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

/**
 * Authorized, tenant-scoped loaders for Slice 2 immutable print views.
 *
 * Every loader:
 *  1. Enforces exact RBAC permission (`consultations:read`, `billing:read`,
 *     `admissions:read`, `hic:read`) plus `DOCTOR` care-relationship check where clinical.
 *  2. Reads strictly inside `withTenantTransaction` (FORCE RLS + tenant GUCs).
 *  3. Computes a deterministic SHA-256 snapshot digest over the issued record + all
 *     appended amendments/payments/refunds.
 *  4. Appends a zero-PHI `PRINT_VIEW` AuditLog event (IDs + digest only, never text bodies).
 */

export async function getConsultationPrintData(
  consultationId: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "consultations:read");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const consultation = await tx.consultation.findFirst({
      where: {
        id: consultationId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      include: {
        organization: { select: { id: true, name: true, slug: true } },
        facility: { select: { id: true, code: true, name: true, timezone: true } },
        patient: {
          select: {
            id: true,
            uhid: true,
            fullName: true,
            ageYears: true,
            gender: true,
            dateOfBirth: true,
            mergedIntoPatientId: true,
          },
        },
        doctor: {
          select: {
            id: true,
            name: true,
            department: true,
            speciality: true,
            credentials: {
              where: {
                facilityId: tenant.facilityId,
                verificationStatus: "VERIFIED",
              },
              select: {
                credentialType: true,
                issuingBody: true,
                registrationNumber: true,
                expiresAt: true,
              },
              orderBy: { issuedAt: "desc" },
            },
          },
        },
        appointment: {
          select: { id: true, scheduledAt: true, department: true, reason: true },
        },
        prescriptions: {
          orderBy: { id: "asc" },
          select: {
            id: true,
            medicineName: true,
            dosage: true,
            frequency: true,
            duration: true,
            instructions: true,
          },
        },
        amendments: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            amendmentText: true,
            reason: true,
            addendumDiagnosis: true,
            createdAt: true,
            author: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!consultation) throw notFound("Consultation not found");
    await assertDoctorPatientCareRelationship(tx, verified, tenant, consultation.patientId);

    const activeAllergies = await tx.patientAllergy.findMany({
      where: {
        patientId: consultation.patientId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "ACTIVE",
      },
      orderBy: [{ severity: "desc" }, { id: "asc" }],
      select: { id: true, substance: true, reaction: true, severity: true },
    });

    const snapshotDigest = computeDocumentSnapshotDigest("CONSULTATION", {
      id: consultation.id,
      patientId: consultation.patientId,
      doctorId: consultation.doctorId,
      appointmentId: consultation.appointmentId,
      symptoms: consultation.symptoms,
      diagnosis: consultation.diagnosis,
      icd10Code: consultation.icd10Code,
      notes: consultation.notes,
      advice: consultation.advice,
      signedAt: consultation.signedAt,
      allergyConflictAcked: consultation.allergyConflictAcked,
      allergyConflictReason: consultation.allergyConflictReason,
      prescriptions: consultation.prescriptions,
      amendments: consultation.amendments.map((a) => ({
        id: a.id,
        amendmentText: a.amendmentText,
        reason: a.reason,
        addendumDiagnosis: a.addendumDiagnosis,
        authorId: a.author.id,
        createdAt: a.createdAt,
      })),
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PRINT_VIEW",
        entityType: "Consultation",
        entityId: consultation.id,
        details: {
          patientId: consultation.patientId,
          amendmentCount: consultation.amendments.length,
          snapshotDigest,
        },
      },
    });

    return {
      consultation,
      activeAllergies,
      snapshotDigest,
      printedAt: new Date(),
      printedByName: verified.name,
    };
  });
}

export async function getBillPrintData(billId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "billing:read");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const bill = await tx.bill.findFirst({
      where: {
        id: billId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      include: {
        organization: { select: { id: true, name: true, slug: true } },
        facility: { select: { id: true, code: true, name: true, timezone: true } },
        patient: {
          select: { id: true, uhid: true, fullName: true, ageYears: true, gender: true },
        },
        admission: {
          select: {
            id: true,
            admissionAt: true,
            status: true,
            bed: { select: { bedNumber: true, ward: { select: { name: true } } } },
          },
        },
        items: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            category: true,
            description: true,
            quantity: true,
            unitPricePaise: true,
            totalPaise: true,
          },
        },
        payments: {
          orderBy: [{ paidAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            kind: true,
            amountPaise: true,
            mode: true,
            reference: true,
            reason: true,
            paidAt: true,
            recordedBy: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!bill) throw notFound("Bill not found");

    const gst = splitTaxPaise(bill.taxPaise, bill.taxRateBps);
    const hasRefunds = bill.payments.some((p) => p.kind === "REFUND");

    const snapshotDigest = computeDocumentSnapshotDigest("BILL", {
      id: bill.id,
      billNumber: bill.billNumber,
      patientId: bill.patientId,
      subtotalPaise: bill.subtotalPaise,
      discountPaise: bill.discountPaise,
      taxRateBps: bill.taxRateBps,
      taxPaise: bill.taxPaise,
      grandTotalPaise: bill.grandTotalPaise,
      amountPaidPaise: bill.amountPaidPaise,
      balancePaise: bill.balancePaise,
      paymentStatus: bill.paymentStatus,
      items: bill.items,
      payments: bill.payments.map((p) => ({
        id: p.id,
        kind: p.kind,
        amountPaise: p.amountPaise,
        mode: p.mode,
        reference: p.reference,
        reason: p.reason,
        paidAt: p.paidAt,
      })),
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PRINT_VIEW",
        entityType: "Bill",
        entityId: bill.id,
        details: {
          patientId: bill.patientId,
          billNumber: bill.billNumber,
          paymentStatus: bill.paymentStatus,
          hasRefunds,
          snapshotDigest,
        },
      },
    });

    return {
      bill,
      gst,
      hasRefunds,
      snapshotDigest,
      printedAt: new Date(),
      printedByName: verified.name,
    };
  });
}

export async function getDischargePrintData(
  dischargeId: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "admissions:read");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const discharge = await tx.discharge.findFirst({
      where: {
        id: dischargeId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      include: {
        organization: { select: { id: true, name: true, slug: true } },
        facility: { select: { id: true, code: true, name: true, timezone: true } },
        dischargedBy: { select: { id: true, name: true } },
        overrideBy: { select: { id: true, name: true } },
        admission: {
          include: {
            patient: {
              select: {
                id: true,
                uhid: true,
                fullName: true,
                ageYears: true,
                gender: true,
              },
            },
            attendingDoctor: {
              select: { id: true, name: true, department: true, speciality: true },
            },
            bed: { select: { bedNumber: true, ward: { select: { name: true } } } },
            bill: {
              select: {
                id: true,
                billNumber: true,
                grandTotalPaise: true,
                balancePaise: true,
                paymentStatus: true,
              },
            },
          },
        },
      },
    });

    if (!discharge) throw notFound("Discharge summary not found");
    await assertDoctorPatientCareRelationship(
      tx,
      verified,
      tenant,
      discharge.admission.patientId
    );

    const consultations = await tx.consultation.findMany({
      where: {
        patientId: discharge.admission.patientId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        signedAt: {
          gte: discharge.admission.admissionAt,
          lte: discharge.dischargeAt,
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        diagnosis: true,
        icd10Code: true,
        signedAt: true,
        prescriptions: {
          orderBy: { id: "asc" },
          select: {
            id: true,
            medicineName: true,
            dosage: true,
            frequency: true,
            duration: true,
          },
        },
        amendments: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            amendmentText: true,
            reason: true,
            createdAt: true,
          },
        },
      },
    });

    const snapshotDigest = computeDocumentSnapshotDigest("DISCHARGE", {
      id: discharge.id,
      admissionId: discharge.admissionId,
      patientId: discharge.admission.patientId,
      dischargeAt: discharge.dischargeAt,
      diagnosis: discharge.diagnosis,
      summary: discharge.summary,
      advice: discharge.advice,
      followUp: discharge.followUp,
      finalStatus: discharge.finalStatus,
      adminOverrideUsed: discharge.adminOverrideUsed,
      overrideReason: discharge.overrideReason,
      consultations,
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PRINT_VIEW",
        entityType: "Discharge",
        entityId: discharge.id,
        details: {
          admissionId: discharge.admissionId,
          patientId: discharge.admission.patientId,
          adminOverrideUsed: discharge.adminOverrideUsed,
          snapshotDigest,
        },
      },
    });

    return {
      discharge,
      consultations,
      snapshotDigest,
      printedAt: new Date(),
      printedByName: verified.name,
    };
  });
}

export async function getConsentPrintData(
  consentId: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const consent = await tx.careConsent.findFirst({
      where: {
        id: consentId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      include: {
        organization: { select: { id: true, name: true, slug: true } },
        facility: { select: { id: true, code: true, name: true, timezone: true } },
        patient: {
          select: {
            id: true,
            uhid: true,
            fullName: true,
            ageYears: true,
            gender: true,
          },
        },
        careService: {
          select: {
            id: true,
            code: true,
            category: true,
            nameEn: true,
            nameHi: true,
            defaultMode: true,
            feePaise: true,
          },
        },
        recordedBy: { select: { id: true, name: true } },
      },
    });

    if (!consent) throw notFound("CareConsent record not found");
    await assertDoctorPatientCareRelationship(tx, verified, tenant, consent.patientId);

    const snapshotDigest = computeDocumentSnapshotDigest("CARE_CONSENT", {
      id: consent.id,
      patientId: consent.patientId,
      careServiceId: consent.careServiceId,
      version: consent.version,
      language: consent.language,
      feePaiseDisclosed: consent.feePaiseDisclosed,
      consentGiven: consent.consentGiven,
      consentTextHash: consent.consentTextHash,
      consentedAt: consent.consentedAt,
      revokedAt: consent.revokedAt,
      revokedReason: consent.revokedReason,
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PRINT_VIEW",
        entityType: "CareConsent",
        entityId: consent.id,
        details: {
          patientId: consent.patientId,
          careServiceId: consent.careServiceId,
          version: consent.version,
          language: consent.language,
          consentGiven: consent.consentGiven,
          revoked: Boolean(consent.revokedAt),
          snapshotDigest,
        },
      },
    });

    return {
      consent,
      snapshotDigest,
      printedAt: new Date(),
      printedByName: verified.name,
    };
  });
}
