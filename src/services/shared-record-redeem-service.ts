import { createHash, timingSafeEqual } from "node:crypto";
import type { Prisma, RecordShareRecipientKind } from "@/generated/prisma/client";
import { prisma, withTenantTransaction } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import { isMentalHealthExcludedText } from "@/lib/ai/deidentify";
import { ALLOWED_SHARE_SCOPES, SLICE17_DISCLAIMERS } from "@/lib/slice17-coordination";

/**
 * Narrow, read-only redemption service for Slice 17 SharedHealthRecordGrant tokens.
 *
 * Security Guarantees:
 *  - Accepts opaque `shg_...` token strictly via POST JSON body (never URL path/query).
 *  - Hashes with SHA-256; never stores or logs plaintext token.
 *  - Constant-time hash comparison via `crypto.timingSafeEqual`.
 *  - Uniform generic 404 (`SHARE_GRANT_UNAVAILABLE`) for malformed, unknown, expired,
 *    revoked, or inactive-facility tokens (zero patient enumeration, zero PHI in errors).
 *  - Re-validates DB revocation & expiry inside the tenant transaction right before read.
 *  - Strictly allow-listed scopes and safe scalar fields ONLY; `MentalHealthNote` is
 *    never queried and indirect MH text/departments are filtered/redacted.
 */

const SHARE_TOKEN_FORMAT_RE = /^shg_[A-Za-z0-9_-]{20,64}$/;
const ALLOWED_SCOPE_SET = new Set<string>(ALLOWED_SHARE_SCOPES);

export const SHARE_GRANT_UNAVAILABLE_MESSAGE =
  "Share grant is invalid, expired, or revoked.";

export function hashShareToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function isValidShareTokenFormat(rawToken: string): boolean {
  return typeof rawToken === "string" && SHARE_TOKEN_FORMAT_RE.test(rawToken.trim());
}

export function sanitizeAllowedShareScopes(rawScopes: unknown): Array<(typeof ALLOWED_SHARE_SCOPES)[number]> {
  if (!Array.isArray(rawScopes)) return [];
  const out: Array<(typeof ALLOWED_SHARE_SCOPES)[number]> = [];
  const seen = new Set<string>();
  for (const item of rawScopes) {
    if (typeof item !== "string") continue;
    const normalized = item.trim().toUpperCase();
    if (
      normalized.includes("MENTAL") ||
      normalized.includes("PSYCH") ||
      normalized.includes("MHCA")
    ) {
      continue;
    }
    if (ALLOWED_SCOPE_SET.has(normalized) && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized as (typeof ALLOWED_SHARE_SCOPES)[number]);
    }
  }
  return out;
}

export function constantTimeHexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(a) || !/^[a-f0-9]{64}$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function isMentalHealthDepartment(dept: string | null | undefined): boolean {
  if (!dept) return false;
  const up = dept.toUpperCase();
  return (
    up.includes("MENTAL") ||
    up.includes("PSYCH") ||
    up.includes("COUNSEL") ||
    up.includes("MHCA")
  );
}

function unavailableError(): AppError {
  return new AppError(404, "SHARE_GRANT_UNAVAILABLE", SHARE_GRANT_UNAVAILABLE_MESSAGE);
}

interface ResolvedGrantRow {
  grant_id: string;
  organization_id: string;
  facility_id: string;
  facility_code: string;
  facility_name: string;
  patient_id: string;
  grant_ref: string;
  recipient_kind: RecordShareRecipientKind;
  allowed_scopes_json: unknown;
  mental_health_excluded: boolean;
  expires_at: Date;
  access_code_hash: string;
}

export interface RedeemedSharedRecord {
  grantRef: string;
  facility: { code: string; name: string };
  recipientKind: RecordShareRecipientKind;
  expiresAt: string;
  allowedScopes: string[];
  mentalHealthExcluded: true;
  disclaimer: string;
  records: {
    demographics?: {
      uhid: string;
      fullName: string;
      ageYears: number;
      gender: string;
    };
    appointments?: Array<{
      scheduledAt: string;
      status: string;
      department: string;
      doctorName: string;
    }>;
    vitals?: Array<{
      recordedAt: string;
      systolicMmHg: number | null;
      diastolicMmHg: number | null;
      heartRateBpm: number | null;
      tempCelsiusTenths: number | null;
      spo2Pct: number | null;
      respRatePerMin: number | null;
      weightGrams: number | null;
      heightCmTenths: number | null;
      criticalFlag: string;
    }>;
    allergies?: Array<{
      substance: string;
      severity: string;
      reaction: string;
    }>;
    prescriptions?: Array<{
      prescribedAt: string;
      medicineName: string;
      dosage: string;
      frequency: string;
      duration: string;
    }>;
    labReports?: Array<{
      accessionNumber: string;
      testName: string;
      loincCode: string | null;
      status: string;
      latestValue: string | null;
      latestUnit: string | null;
      interpretation: string | null;
      recordedAt: string | null;
    }>;
    dischargeSummaries?: Array<{
      dischargeAt: string;
      diagnosis: string;
      advice: string;
      followUp: string | null;
    }>;
    immunizations?: Array<{
      vaccineName: string;
      doseNumber: number;
      administeredAt: string;
      nextDueDate: string | null;
    }>;
  };
}

export async function redeemSharedHealthRecordToken(
  rawToken: string
): Promise<RedeemedSharedRecord> {
  const token = rawToken.trim();
  if (!isValidShareTokenFormat(token)) {
    throw unavailableError();
  }

  const candidateHash = hashShareToken(token);
  const rows = await prisma.$queryRaw<ResolvedGrantRow[]>`
    SELECT * FROM public.resolve_shared_record_grant_by_hash(${candidateHash})
  `;
  const resolved = rows[0];
  if (
    !resolved ||
    !resolved.mental_health_excluded ||
    !constantTimeHexEqual(candidateHash, resolved.access_code_hash)
  ) {
    throw unavailableError();
  }

  const safeScopes = sanitizeAllowedShareScopes(resolved.allowed_scopes_json);
  const scopeSet = new Set(safeScopes);

  // Open RLS-scoped tenant transaction with empty userId so MentalHealthNote fails closed.
  return withTenantTransaction(
    {
      organizationId: resolved.organization_id,
      facilityId: resolved.facility_id,
      userId: null,
    },
    async (tx) => {
      // Re-verify live status, expiry, revocation, and MH exclusion atomically inside TX
      // so concurrent revocation takes effect immediately.
      const liveGrant = await tx.sharedHealthRecordGrant.findFirst({
        where: {
          id: resolved.grant_id,
          organizationId: resolved.organization_id,
          facilityId: resolved.facility_id,
          status: "ACTIVE",
          revokedAt: null,
          mentalHealthExcluded: true,
          expiresAt: { gt: new Date() },
        },
        select: {
          id: true,
          grantRef: true,
          patientId: true,
          recipientKind: true,
          expiresAt: true,
        },
      });
      if (!liveGrant) {
        throw unavailableError();
      }

      const baseWhere = {
        organizationId: resolved.organization_id,
        facilityId: resolved.facility_id,
        patientId: liveGrant.patientId,
      };

      const records: RedeemedSharedRecord["records"] = {};

      if (scopeSet.has("DEMOGRAPHICS")) {
        const patient = await tx.patient.findFirst({
          where: {
            id: liveGrant.patientId,
            organizationId: resolved.organization_id,
            facilityId: resolved.facility_id,
          },
          select: { uhid: true, fullName: true, ageYears: true, gender: true },
        });
        if (patient) {
          records.demographics = {
            uhid: patient.uhid,
            fullName: patient.fullName,
            ageYears: patient.ageYears,
            gender: patient.gender,
          };
        }
      }

      if (scopeSet.has("APPOINTMENTS")) {
        const appts = await tx.appointment.findMany({
          where: baseWhere,
          orderBy: { scheduledAt: "desc" },
          take: 25,
          select: {
            scheduledAt: true,
            status: true,
            department: true,
            doctor: { select: { name: true } },
          },
        });
        records.appointments = appts
          .filter((a) => !isMentalHealthDepartment(a.department))
          .map((a) => ({
            scheduledAt: a.scheduledAt.toISOString(),
            status: a.status,
            department: a.department,
            doctorName: a.doctor.name,
          }));
      }

      if (scopeSet.has("VITALS")) {
        const vitals = await tx.patientVital.findMany({
          where: baseWhere,
          orderBy: { recordedAt: "desc" },
          take: 25,
          select: {
            recordedAt: true,
            systolicMmHg: true,
            diastolicMmHg: true,
            heartRateBpm: true,
            tempCelsiusTenths: true,
            spo2Pct: true,
            respRatePerMin: true,
            weightGrams: true,
            heightCmTenths: true,
            criticalFlag: true,
          },
        });
        records.vitals = vitals.map((v) => ({
          recordedAt: v.recordedAt.toISOString(),
          systolicMmHg: v.systolicMmHg,
          diastolicMmHg: v.diastolicMmHg,
          heartRateBpm: v.heartRateBpm,
          tempCelsiusTenths: v.tempCelsiusTenths,
          spo2Pct: v.spo2Pct,
          respRatePerMin: v.respRatePerMin,
          weightGrams: v.weightGrams,
          heightCmTenths: v.heightCmTenths,
          criticalFlag: v.criticalFlag,
        }));
      }

      if (scopeSet.has("ALLERGIES")) {
        const allergies = await tx.patientAllergy.findMany({
          where: { ...baseWhere, status: "ACTIVE" },
          orderBy: { createdAt: "desc" },
          take: 30,
          select: { substance: true, severity: true, reaction: true },
        });
        records.allergies = allergies;
      }

      if (scopeSet.has("PRESCRIPTIONS")) {
        const consults = await tx.consultation.findMany({
          where: baseWhere,
          orderBy: { createdAt: "desc" },
          take: 20,
          select: {
            createdAt: true,
            diagnosis: true,
            notes: true,
            appointment: { select: { department: true } },
            prescriptions: {
              select: {
                medicineName: true,
                dosage: true,
                frequency: true,
                duration: true,
              },
            },
          },
        });
        const items: NonNullable<RedeemedSharedRecord["records"]["prescriptions"]> = [];
        for (const c of consults) {
          if (
            isMentalHealthDepartment(c.appointment?.department) ||
            isMentalHealthExcludedText(c.diagnosis) ||
            isMentalHealthExcludedText(c.notes)
          ) {
            continue;
          }
          for (const p of c.prescriptions) {
            items.push({
              prescribedAt: c.createdAt.toISOString(),
              medicineName: p.medicineName,
              dosage: p.dosage,
              frequency: p.frequency,
              duration: p.duration,
            });
          }
        }
        records.prescriptions = items;
      }

      if (scopeSet.has("LAB_REPORTS")) {
        const orders = await tx.labOrder.findMany({
          where: {
            ...baseWhere,
            status: { in: ["RESULTED", "VERIFIED"] },
          },
          orderBy: { createdAt: "desc" },
          take: 25,
          select: {
            accessionNumber: true,
            status: true,
            test: { select: { name: true, loincCode: true } },
            results: {
              orderBy: { version: "desc" },
              take: 1,
              select: {
                textValue: true,
                unit: true,
                interpretation: true,
                createdAt: true,
              },
            },
          },
        });
        records.labReports = orders.map((o) => {
          const latest = o.results[0];
          return {
            accessionNumber: o.accessionNumber,
            testName: o.test.name,
            loincCode: o.test.loincCode,
            status: o.status,
            latestValue: latest?.textValue ?? null,
            latestUnit: latest?.unit ?? null,
            interpretation: latest?.interpretation ?? null,
            recordedAt: latest ? latest.createdAt.toISOString() : null,
          };
        });
      }

      if (scopeSet.has("DISCHARGE_SUMMARIES")) {
        const discharges = await tx.discharge.findMany({
          where: {
            organizationId: resolved.organization_id,
            facilityId: resolved.facility_id,
            admission: { patientId: liveGrant.patientId },
          },
          orderBy: { dischargeAt: "desc" },
          take: 10,
          select: {
            dischargeAt: true,
            diagnosis: true,
            advice: true,
            followUp: true,
          },
        });
        records.dischargeSummaries = discharges.map((d) => ({
          dischargeAt: d.dischargeAt.toISOString(),
          diagnosis: isMentalHealthExcludedText(d.diagnosis)
            ? "[EXCLUDED_MHCA_2017]"
            : d.diagnosis,
          advice: isMentalHealthExcludedText(d.advice)
            ? "[EXCLUDED_MHCA_2017]"
            : d.advice,
          followUp:
            d.followUp && isMentalHealthExcludedText(d.followUp)
              ? "[EXCLUDED_MHCA_2017]"
              : d.followUp,
        }));
      }

      if (scopeSet.has("IMMUNIZATIONS")) {
        const imms = await tx.immunizationRecord.findMany({
          where: baseWhere,
          orderBy: { administeredAt: "desc" },
          take: 30,
          select: {
            vaccineName: true,
            doseNumber: true,
            administeredAt: true,
            nextDueDate: true,
          },
        });
        records.immunizations = imms.map((i) => ({
          vaccineName: i.vaccineName,
          doseNumber: i.doseNumber,
          administeredAt: i.administeredAt.toISOString(),
          nextDueDate: i.nextDueDate ? i.nextDueDate.toISOString() : null,
        }));
      }

      // Security audit event with ZERO plaintext token and ZERO patient PHI.
      await tx.auditLog.create({
        data: {
          organizationId: resolved.organization_id,
          facilityId: resolved.facility_id,
          actorUserId: null,
          action: "RECORD_SHARE_GRANT_REDEEMED",
          entityType: "SharedHealthRecordGrant",
          entityId: liveGrant.id,
          details: {
            grantRef: liveGrant.grantRef,
            recipientKind: liveGrant.recipientKind,
            scopeCount: safeScopes.length,
            mentalHealthExcluded: true,
          } as Prisma.InputJsonValue,
        },
      });

      return {
        grantRef: liveGrant.grantRef,
        facility: { code: resolved.facility_code, name: resolved.facility_name },
        recipientKind: liveGrant.recipientKind,
        expiresAt: liveGrant.expiresAt.toISOString(),
        allowedScopes: safeScopes,
        mentalHealthExcluded: true,
        disclaimer: SLICE17_DISCLAIMERS.sharing,
        records,
      };
    }
  );
}
