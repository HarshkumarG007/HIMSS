import { withTenantRead } from "@/lib/prisma";
import { notFound } from "@/lib/errors";
import { assertPermission, isClinicalTextRedactedRole, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

export interface JourneyEvent {
  id: string;
  stage:
    | "REGISTRATION"
    | "APPOINTMENT"
    | "QUEUE_TOKEN"
    | "VITALS"
    | "CONSULTATION"
    | "PHARMACY"
    | "LAB"
    | "ADMISSION"
    | "ICU_FLOWSHEET"
    | "IMMUNIZATION"
    | "FOLLOW_UP"
    | "BILLING"
    | "DISCHARGE";
  occurredAt: string;
  title: string;
  status: string;
  summary: string;
}

/**
 * Unified Patient Journey Timeline (excludes MentalHealthNote strictly).
 * Honours `isClinicalTextRedactedRole` and `DOCTOR` care-relationship scoping.
 */
export async function getPatientJourneyTimeline(
  patientId: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "patients:read");
  const tenant = requireTenantContext(verified);
  const redacted = isClinicalTextRedactedRole(verified.role);
  const isDoctor = verified.role === "DOCTOR";

  return withTenantRead(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);

    const patient = await tx.patient.findFirst({
      where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, uhid: true, fullName: true, createdAt: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    const [
      appointments,
      tokens,
      vitals,
      consultations,
      dispenses,
      labOrders,
      admissions,
      icuEntries,
      immunizations,
      followUps,
      bills,
    ] = await Promise.all([
      tx.appointment.findMany({
        where: { patientId },
        orderBy: { scheduledAt: "desc" },
        take: 25,
        select: { id: true, scheduledAt: true, department: true, status: true, doctor: { select: { name: true } } },
      }),
      tx.queueToken.findMany({
        where: { patientId },
        orderBy: { createdAt: "desc" },
        take: 25,
        select: { id: true, tokenDisplay: true, status: true, createdAt: true },
      }),
      tx.patientVital.findMany({
        where: { patientId },
        orderBy: { recordedAt: "desc" },
        take: 20,
        select: { id: true, recordedAt: true, criticalFlag: true, spo2Pct: true, systolicMmHg: true },
      }),
      redacted
        ? Promise.resolve([])
        : tx.consultation.findMany({
            where: { patientId, ...(isDoctor ? { doctorId: verified.doctorId ?? "__unlinked__" } : {}) },
            orderBy: { createdAt: "desc" },
            take: 20,
            select: { id: true, createdAt: true, diagnosis: true, signedAt: true },
          }),
      redacted
        ? Promise.resolve([])
        : tx.pharmacyDispense.findMany({
            where: { patientId },
            orderBy: { createdAt: "desc" },
            take: 20,
            select: { id: true, dispenseNumber: true, quantityDispensed: true, createdAt: true, medication: { select: { genericName: true } } },
          }),
      tx.labOrder.findMany({
        where: { patientId },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, accessionNumber: true, status: true, hasCriticalResult: true, createdAt: true, test: { select: { name: true } } },
      }),
      tx.admission.findMany({
        where: { patientId },
        orderBy: { admissionAt: "desc" },
        take: 10,
        select: {
          id: true,
          admissionAt: true,
          department: true,
          status: true,
          discharge: { select: { id: true, dischargeAt: true } },
        },
      }),
      redacted
        ? Promise.resolve([])
        : tx.icuFlowsheetEntry.findMany({
            where: { patientId },
            orderBy: { recordedAt: "desc" },
            take: 15,
            select: { id: true, recordedAt: true, alertLevel: true, gcsScore: true },
          }),
      redacted
        ? Promise.resolve([])
        : tx.immunizationRecord.findMany({
            where: { patientId },
            orderBy: { administeredAt: "desc" },
            take: 20,
            select: { id: true, vaccineName: true, doseNumber: true, administeredAt: true },
          }),
      tx.followUpReminder.findMany({
        where: { patientId },
        orderBy: { dueDate: "asc" },
        take: 20,
        select: { id: true, title: true, category: true, status: true, dueDate: true },
      }),
      isDoctor
        ? Promise.resolve([])
        : tx.bill.findMany({
            where: { patientId },
            orderBy: { createdAt: "desc" },
            take: 15,
            select: { id: true, billNumber: true, paymentStatus: true, balancePaise: true, createdAt: true },
          }),
    ]);

    const events: JourneyEvent[] = [
      {
        id: `reg-${patient.id}`,
        stage: "REGISTRATION",
        occurredAt: patient.createdAt.toISOString(),
        title: `Registered (${patient.uhid})`,
        status: "COMPLETED",
        summary: "Patient record created in facility.",
      },
    ];

    for (const a of appointments) {
      events.push({
        id: `appt-${a.id}`,
        stage: "APPOINTMENT",
        occurredAt: a.scheduledAt.toISOString(),
        title: `Appointment · ${a.department}`,
        status: a.status,
        summary: `Assigned to ${a.doctor.name}`,
      });
    }
    for (const t of tokens) {
      events.push({
        id: `tok-${t.id}`,
        stage: "QUEUE_TOKEN",
        occurredAt: t.createdAt.toISOString(),
        title: `Queue Token ${t.tokenDisplay}`,
        status: t.status,
        summary: "Physical OPD queue token lifecycle.",
      });
    }
    for (const v of vitals) {
      events.push({
        id: `vit-${v.id}`,
        stage: "VITALS",
        occurredAt: v.recordedAt.toISOString(),
        title: `Vitals (${v.criticalFlag})`,
        status: v.criticalFlag,
        summary: `SpO2: ${v.spo2Pct ?? "-"}% · SBP: ${v.systolicMmHg ?? "-"} mm[Hg]`,
      });
    }
    for (const c of consultations) {
      events.push({
        id: `con-${c.id}`,
        stage: "CONSULTATION",
        occurredAt: c.createdAt.toISOString(),
        title: c.signedAt ? "Signed Consultation" : "Draft Consultation",
        status: c.signedAt ? "SIGNED" : "DRAFT",
        summary: c.diagnosis,
      });
    }
    for (const d of dispenses) {
      events.push({
        id: `rx-${d.id}`,
        stage: "PHARMACY",
        occurredAt: d.createdAt.toISOString(),
        title: `Dispensed ${d.medication.genericName}`,
        status: "DISPENSED",
        summary: `Ref ${d.dispenseNumber} · Qty ${d.quantityDispensed}`,
      });
    }
    for (const l of labOrders) {
      events.push({
        id: `lab-${l.id}`,
        stage: "LAB",
        occurredAt: l.createdAt.toISOString(),
        title: `Lab · ${l.test.name}`,
        status: l.hasCriticalResult ? "CRITICAL" : l.status,
        summary: `Accession ${l.accessionNumber}`,
      });
    }
    for (const adm of admissions) {
      events.push({
        id: `adm-${adm.id}`,
        stage: "ADMISSION",
        occurredAt: adm.admissionAt.toISOString(),
        title: `IPD Admission · ${adm.department}`,
        status: adm.status,
        summary: "Inpatient admission recorded.",
      });
      if (adm.discharge) {
        events.push({
          id: `dis-${adm.discharge.id}`,
          stage: "DISCHARGE",
          occurredAt: adm.discharge.dischargeAt.toISOString(),
          title: "IPD Discharge",
          status: "COMPLETED",
          summary: "Inpatient stay closed.",
        });
      }
    }
    for (const icu of icuEntries) {
      events.push({
        id: `icu-${icu.id}`,
        stage: "ICU_FLOWSHEET",
        occurredAt: icu.recordedAt.toISOString(),
        title: `ICU Flowsheet (${icu.alertLevel})`,
        status: icu.alertLevel,
        summary: `GCS: ${icu.gcsScore ?? "-"}`,
      });
    }
    for (const imm of immunizations) {
      events.push({
        id: `imm-${imm.id}`,
        stage: "IMMUNIZATION",
        occurredAt: imm.administeredAt.toISOString(),
        title: `Vaccine: ${imm.vaccineName}`,
        status: "ADMINISTERED",
        summary: `Dose ${imm.doseNumber}`,
      });
    }
    for (const fu of followUps) {
      events.push({
        id: `fu-${fu.id}`,
        stage: "FOLLOW_UP",
        occurredAt: fu.dueDate.toISOString(),
        title: `Follow-up: ${fu.title}`,
        status: fu.status,
        summary: fu.category,
      });
    }
    for (const b of bills) {
      events.push({
        id: `bill-${b.id}`,
        stage: "BILLING",
        occurredAt: b.createdAt.toISOString(),
        title: `Bill ${b.billNumber}`,
        status: b.paymentStatus,
        summary: `Balance paise: ${b.balancePaise}`,
      });
    }

    events.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

    return {
      patient: { id: patient.id, uhid: patient.uhid, fullName: patient.fullName },
      clinicalRedacted: redacted,
      mentalHealthNotesExcluded: true,
      eventCount: events.length,
      events,
    };
  });
}
