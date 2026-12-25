import type { Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { deidentifyForAi } from "@/lib/ai/deidentify";
import {
  AI_GLOBAL_DISCLAIMER,
  getActiveAiProviderStatus,
  tryLocalOllamaRefinement,
} from "@/lib/ai/provider";
import {
  buildClinicalSafetyBrief,
  buildMultilingualPatientHandout,
  buildSoapDraftFromNote,
  rankClinicalCodeSuggestions,
} from "@/lib/ai/local-engines";
import { computeEarlyWarningScore, type EarlyWarningInput } from "@/lib/ai/early-warning";
import {
  computeEwmaForecast,
  forecastLabTatBreachRisk,
  forecastPharmacyStockout,
  parseNaturalLanguageOpsQuery,
} from "@/lib/ai/ops-forecast";
import { computeWaitTimeStatsMinutes } from "@/lib/operations-math";
import type { StaffLang } from "@/lib/i18n/staff";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

export async function generateSoapDraft(
  input: {
    patientId?: string;
    rawNoteText: string;
    sourceCategory?: string;
    persistDraft?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ai:clinical_assist");
  const tenant = requireTenantContext(verified);

  let patientName: string | null = null;
  if (input.patientId) {
    patientName = await withTenantRead(tenant, async (tx) => {
      await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId!);
      const p = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { fullName: true },
      });
      if (!p) throw notFound("Patient not found in active facility");
      return p.fullName;
    });
  }

  const deid = deidentifyForAi(input.rawNoteText, {
    patientName,
    sourceCategory: input.sourceCategory,
  });
  const soap = buildSoapDraftFromNote(deid.sanitizedText);
  const ollama = await tryLocalOllamaRefinement({
    systemPrompt:
      "Rewrite this de-identified draft into concise non-diagnostic SOAP bullet points. Never diagnose or prescribe.",
    sanitizedUserPrompt: deid.sanitizedText,
  });

  const payload = {
    providerStatus: getActiveAiProviderStatus(),
    deidentification: {
      redactionCount: deid.redactionCount,
      redactionCategories: deid.redactionCategories,
      inputSha256: deid.inputSha256,
      disclaimer: deid.disclaimer,
    },
    soap,
    ...(ollama.usedOllama ? { localLlmRefinement: ollama.text } : {}),
    ...(ollama.warning ? { providerFallbackWarning: ollama.warning } : {}),
  };

  let reviewRecordId: string | null = null;
  if (input.persistDraft !== false) {
    reviewRecordId = await withTenantTransaction(tenant, async (tx) => {
      const row = await tx.aiDraftReview.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          patientId: input.patientId ?? null,
          engineKind: "SOAP_DRAFT",
          providerMode: ollama.usedOllama ? "OLLAMA_LOCAL" : "DETERMINISTIC_LOCAL",
          modelLabel: ollama.modelLabel,
          inputSha256: deid.inputSha256,
          redactionCount: deid.redactionCount,
          redactionSummary: deid.redactionCategories as Prisma.InputJsonValue,
          draftJson: payload.soap as unknown as Prisma.InputJsonValue,
          citationsJson: soap.missingSafetyChecks as unknown as Prisma.InputJsonValue,
          confidenceBand: soap.confidenceBand,
          requestedById: verified.id,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "AI_DRAFT_GENERATED",
          entityType: "AiDraftReview",
          entityId: row.id,
          details: {
            engineKind: "SOAP_DRAFT",
            providerMode: ollama.usedOllama ? "OLLAMA_LOCAL" : "DETERMINISTIC_LOCAL",
            redactionCount: deid.redactionCount,
            inputSha256: deid.inputSha256,
          },
        },
      });
      return row.id;
    });
  }

  return { reviewRecordId, ...payload };
}

export async function generateCodeAssist(
  input: {
    query: string;
    system?: "ICD_10" | "ICD_11" | "LOINC" | "INN";
    limit?: number;
    persistDraft?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ai:clinical_assist");
  const tenant = requireTenantContext(verified);
  const deid = deidentifyForAi(input.query);
  const result = rankClinicalCodeSuggestions(deid.sanitizedText, input.system, input.limit ?? 5);

  let reviewRecordId: string | null = null;
  if (input.persistDraft) {
    reviewRecordId = await withTenantTransaction(tenant, async (tx) => {
      const row = await tx.aiDraftReview.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          engineKind: "CODE_ASSIST",
          providerMode: "DETERMINISTIC_LOCAL",
          modelLabel: "hospitalos-code-ranker-v1",
          inputSha256: deid.inputSha256,
          redactionCount: deid.redactionCount,
          redactionSummary: deid.redactionCategories as Prisma.InputJsonValue,
          draftJson: result.suggestions as unknown as Prisma.InputJsonValue,
          citationsJson: result.suggestions.map((s) => s.entry.code) as Prisma.InputJsonValue,
          confidenceBand: "TOKEN_OVERLAP_STARTER",
          requestedById: verified.id,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "AI_DRAFT_GENERATED",
          entityType: "AiDraftReview",
          entityId: row.id,
          details: { engineKind: "CODE_ASSIST", resultCount: result.suggestions.length },
        },
      });
      return row.id;
    });
  }

  return {
    reviewRecordId,
    redactionCount: deid.redactionCount,
    ...result,
  };
}

export async function generateHandoutDraft(
  input: {
    patientId?: string;
    language: StaffLang;
    careInstructions: string;
    followUpDays?: number | null;
    redFlagSymptoms?: string | null;
    persistDraft?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ai:clinical_assist");
  const tenant = requireTenantContext(verified);

  if (input.patientId) {
    await withTenantRead(tenant, async (tx) => {
      await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId!);
      const exists = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      });
      if (!exists) throw notFound("Patient not found in active facility");
    });
  }

  const deid = deidentifyForAi(input.careInstructions);
  const handout = buildMultilingualPatientHandout(input);

  let reviewRecordId: string | null = null;
  if (input.persistDraft !== false) {
    reviewRecordId = await withTenantTransaction(tenant, async (tx) => {
      const row = await tx.aiDraftReview.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          patientId: input.patientId ?? null,
          engineKind: "HANDOUT_TRANSLATE",
          providerMode: "DETERMINISTIC_LOCAL",
          modelLabel: `hospitalos-handout-${input.language.toLowerCase()}-v1`,
          inputSha256: deid.inputSha256,
          redactionCount: deid.redactionCount,
          redactionSummary: deid.redactionCategories as Prisma.InputJsonValue,
          draftJson: handout as unknown as Prisma.InputJsonValue,
          citationsJson: [] as Prisma.InputJsonValue,
          confidenceBand: "TEMPLATE_DRAFT",
          requestedById: verified.id,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "AI_DRAFT_GENERATED",
          entityType: "AiDraftReview",
          entityId: row.id,
          details: { engineKind: "HANDOUT_TRANSLATE", language: input.language },
        },
      });
      return row.id;
    });
  }

  return { reviewRecordId, redactionCount: deid.redactionCount, handout };
}

export async function runEarlyWarningCalculator(
  input: EarlyWarningInput,
  actor: AuthenticatedUser
) {
  assertPermission(actor, "ai:clinical_assist");
  return computeEarlyWarningScore(input);
}

export async function generatePatientSafetyBrief(
  input: { patientId: string; persistDraft?: boolean },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ai:clinical_assist");
  const tenant = requireTenantContext(verified);

  const brief = await withTenantRead(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
    const [patient, allergies, activeMeds, vitals, criticalLabs] = await Promise.all([
      tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      }),
      tx.patientAllergy.findMany({
        where: { patientId: input.patientId, status: "ACTIVE" },
        select: { id: true, substance: true, severity: true },
        take: 50,
      }),
      tx.activeMedication.findMany({
        where: { patientId: input.patientId, status: "ACTIVE" },
        select: { id: true, medicationName: true },
        take: 50,
      }),
      tx.patientVital.findMany({
        where: { patientId: input.patientId },
        orderBy: { recordedAt: "desc" },
        take: 5,
        select: {
          recordedAt: true,
          respRatePerMin: true,
          spo2Pct: true,
          systolicMmHg: true,
          heartRateBpm: true,
          tempCelsiusTenths: true,
        },
      }),
      tx.labOrder.findMany({
        where: { patientId: input.patientId, hasCriticalResult: true },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          test: { select: { name: true } },
          results: { orderBy: { version: "desc" }, take: 1, select: { textValue: true } },
        },
      }),
    ]);

    if (!patient) throw notFound("Patient not found in active facility");

    const latest = vitals[0] ?? null;
    const spo2Series = vitals
      .filter((v): v is typeof v & { spo2Pct: number } => v.spo2Pct !== null)
      .map((v) => ({ recordedAt: v.recordedAt.toISOString(), spo2Pct: v.spo2Pct }));

    return buildClinicalSafetyBrief({
      patientId: input.patientId,
      allergies,
      activeMedications: activeMeds,
      latestVitals: latest
        ? {
            respRatePerMin: latest.respRatePerMin,
            spo2Pct: latest.spo2Pct,
            systolicMmHg: latest.systolicMmHg,
            heartRateBpm: latest.heartRateBpm,
            tempCelsiusTenths: latest.tempCelsiusTenths,
          }
        : null,
      spo2Series,
      criticalLabs: criticalLabs.map((l) => ({
        id: l.id,
        testName: l.test.name,
        textValue: l.results[0]?.textValue ?? "CRITICAL",
      })),
    });
  });

  let reviewRecordId: string | null = null;
  if (input.persistDraft !== false) {
    const deid = deidentifyForAi(JSON.stringify(brief.trendObservations));
    reviewRecordId = await withTenantTransaction(tenant, async (tx) => {
      const row = await tx.aiDraftReview.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          patientId: input.patientId,
          engineKind: "SAFETY_BRIEF",
          providerMode: "DETERMINISTIC_LOCAL",
          modelLabel: "hospitalos-safety-brief-v1",
          inputSha256: deid.inputSha256,
          redactionCount: 0,
          redactionSummary: {} as Prisma.InputJsonValue,
          draftJson: brief as unknown as Prisma.InputJsonValue,
          citationsJson: brief.citations as unknown as Prisma.InputJsonValue,
          confidenceBand: "EVIDENCE_CITED_RULES",
          requestedById: verified.id,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "AI_DRAFT_GENERATED",
          entityType: "AiDraftReview",
          entityId: row.id,
          details: {
            engineKind: "SAFETY_BRIEF",
            ddiCount: brief.starterDdiFindings.length,
            mentalHealthNotesIncluded: false,
          },
        },
      });
      return row.id;
    });
  }

  return { reviewRecordId, brief };
}

export async function listAiDraftReviews(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "dashboard:read");
  const tenant = requireTenantContext(verified);
  const canClinical = ["DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH"].includes(verified.role);
  const canOps = ["ADMIN", "RECEPTION", "BILLING_CLERK", "DOCTOR"].includes(verified.role);
  if (!canClinical && !canOps) {
    return { reviews: [], providerStatus: getActiveAiProviderStatus() };
  }

  return withTenantRead(tenant, async (tx) => {
    const reviews = await tx.aiDraftReview.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        ...(!canClinical
          ? { engineKind: { in: ["OPS_FORECAST", "NL_OPS_QUERY"] } }
          : !canOps
            ? { engineKind: { notIn: ["OPS_FORECAST", "NL_OPS_QUERY"] } }
            : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        patientId: true,
        engineKind: true,
        providerMode: true,
        modelLabel: true,
        inputSha256: true,
        redactionCount: true,
        confidenceBand: true,
        reviewStatus: true,
        clinicianNote: true,
        reviewedAt: true,
        createdAt: true,
        requestedBy: { select: { name: true, role: true } },
        reviewedBy: { select: { name: true, role: true } },
      },
    });
    return { reviews, providerStatus: getActiveAiProviderStatus() };
  });
}

export async function reviewAiDraft(
  id: string,
  input: { decision: "ACCEPTED_EDITED" | "REJECTED"; clinicianNote: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ai:clinical_assist");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.aiDraftReview.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, patientId: true, reviewStatus: true, engineKind: true },
    });
    if (!existing) throw notFound("AI draft review record not found");
    if (existing.patientId) {
      await assertDoctorPatientCareRelationship(tx, verified, tenant, existing.patientId);
    }
    if (existing.reviewStatus !== "PENDING_REVIEW") {
      throw conflict("This AI draft has already been reviewed.", "AI_DRAFT_ALREADY_REVIEWED");
    }

    const now = new Date();
    const cas = await tx.aiDraftReview.updateMany({
      where: { id, reviewStatus: "PENDING_REVIEW" },
      data: {
        reviewStatus: input.decision,
        clinicianNote: input.clinicianNote.trim(),
        reviewedById: verified.id,
        reviewedAt: now,
      },
    });
    if (cas.count !== 1) {
      throw conflict("AI draft was reviewed concurrently; please refresh.", "CONCURRENT_MODIFICATION");
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "AI_DRAFT_REVIEWED",
        entityType: "AiDraftReview",
        entityId: id,
        details: {
          engineKind: existing.engineKind,
          decision: input.decision,
        },
      },
    });

    return tx.aiDraftReview.findFirstOrThrow({
      where: { id },
      select: {
        id: true,
        reviewStatus: true,
        clinicianNote: true,
        reviewedAt: true,
      },
    });
  });
}

export async function getOperationalAiForecast(
  windowDays: number,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ai:ops_assist");
  const tenant = requireTenantContext(verified);
  const safeDays = [7, 30, 90].includes(windowDays) ? windowDays : 30;
  const since = new Date(Date.now() - safeDays * 86_400_000);
  const since30 = new Date(Date.now() - 30 * 86_400_000);

  return withTenantRead(tenant, async (tx) => {
    const [tokens, meds, dispenses, pendingLabs, verifiedLabs] = await Promise.all([
      tx.queueToken.findMany({
        where: { createdAt: { gte: since } },
        select: { createdAt: true, checkedInAt: true, calledAt: true },
        take: 5000,
      }),
      tx.medicationCatalog.findMany({
        where: { active: true },
        select: {
          id: true,
          genericName: true,
          batches: {
            where: { recallLocked: false, expiryDate: { gt: new Date() } },
            select: { quantityOnHand: true },
          },
        },
        take: 100,
      }),
      tx.pharmacyDispense.groupBy({
        by: ["medicationId"],
        where: { createdAt: { gte: since30 } },
        _sum: { quantityDispensed: true },
      }),
      tx.labOrder.count({
        where: { status: { in: ["ORDERED", "COLLECTED", "IN_PROCESS"] } },
      }),
      tx.labOrder.findMany({
        where: { status: "VERIFIED", verifiedAt: { not: null }, createdAt: { gte: since } },
        select: {
          createdAt: true,
          verifiedAt: true,
          test: { select: { tatTargetMinutes: true } },
        },
        take: 500,
      }),
    ]);

    // Group daily token volumes for EWMA load forecast
    const dailyMap = new Map<string, number>();
    for (const t of tokens) {
      const day = t.createdAt.toISOString().slice(0, 10);
      dailyMap.set(day, (dailyMap.get(day) ?? 0) + 1);
    }
    const orderedDaily = Array.from(dailyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, count]) => count);

    const queueLoadForecast = computeEwmaForecast(orderedDaily);
    const waitStats = computeWaitTimeStatsMinutes(tokens);

    const dispMap = new Map(dispenses.map((d) => [d.medicationId, d._sum.quantityDispensed ?? 0]));
    const stockoutForecast = meds
      .map((m) =>
        forecastPharmacyStockout({
          medicationId: m.id,
          genericName: m.genericName,
          onHandQty: m.batches.reduce((acc, b) => acc + b.quantityOnHand, 0),
          dispensedLast30Days: dispMap.get(m.id) ?? 0,
        })
      )
      .sort((a, b) => (a.estimatedDaysOfCover ?? 9999) - (b.estimatedDaysOfCover ?? 9999))
      .slice(0, 12);

    const tatSamples = verifiedLabs
      .map((l) => (l.verifiedAt ? (l.verifiedAt.getTime() - l.createdAt.getTime()) / 60_000 : -1))
      .filter((m) => m >= 0 && m <= 14 * 24 * 60);
    const avgTatMin =
      tatSamples.length > 0
        ? Math.round((tatSamples.reduce((a, b) => a + b, 0) / tatSamples.length) * 10) / 10
        : null;
    const avgTargetMin =
      verifiedLabs.length > 0
        ? Math.round(
            verifiedLabs.reduce((a, l) => a + l.test.tatTargetMinutes, 0) / verifiedLabs.length
          )
        : 240;

    return {
      windowDays: safeDays,
      zeroPhi: true,
      queueLoadForecast,
      observedWaitMinutes: waitStats,
      stockoutForecast,
      labTatRisk: forecastLabTatBreachRisk({
        activePendingCount: pendingLabs,
        avgObservedMinutes: avgTatMin,
        targetMinutes: avgTargetMin,
      }),
      disclaimer: AI_GLOBAL_DISCLAIMER,
    };
  });
}

export async function runNaturalLanguageOpsQuery(
  rawQuery: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ai:ops_assist");
  const tenant = requireTenantContext(verified);
  const parsed = parseNaturalLanguageOpsQuery(rawQuery);

  const data = await withTenantRead(tenant, async (tx) => {
    switch (parsed.intent) {
      case "BED_OCCUPANCY": {
        const beds = await tx.bed.groupBy({ by: ["status"], _count: { _all: true } });
        return { beds };
      }
      case "STALLED_REFERRALS": {
        const cutoff = new Date(Date.now() - 24 * 3_600_000);
        const count = await tx.careReferral.count({
          where: { status: "OPEN", createdAt: { lte: cutoff } },
        });
        return { stalledOver24h: count };
      }
      case "FOLLOWUPS_DUE": {
        const counts = await tx.followUpReminder.groupBy({
          by: ["status"],
          _count: { _all: true },
        });
        return { followUpsByStatus: counts };
      }
      case "OPEN_DPDP_REQUESTS": {
        const counts = await tx.dataPrincipalRequest.groupBy({
          by: ["status"],
          _count: { _all: true },
        });
        return { dpdpByStatus: counts };
      }
      case "WAIT_TIME_TREND": {
        const since = new Date(Date.now() - parsed.windowDays * 86_400_000);
        const tokens = await tx.queueToken.findMany({
          where: { createdAt: { gte: since } },
          select: { checkedInAt: true, calledAt: true },
          take: 5000,
        });
        return { waitStats: computeWaitTimeStatsMinutes(tokens) };
      }
      case "PHARMACY_STOCKOUT_RISK": {
        const batches = await tx.pharmacyBatch.count({
          where: { recallLocked: false, quantityOnHand: { lte: 10 } },
        });
        return { lowStockBatchesLte10: batches };
      }
      case "LAB_TAT_RISK": {
        const pending = await tx.labOrder.count({
          where: { status: { in: ["ORDERED", "COLLECTED", "IN_PROCESS"] } },
        });
        return { activePendingLabOrders: pending };
      }
      default:
        return { suggestion: "Try: 'bed occupancy', 'pharmacy stock', 'lab TAT', 'wait time last 7 days', 'stalled referrals', 'follow-ups due', or 'open DPDP requests'." };
    }
  });

  return {
    parsed,
    zeroPhi: true,
    result: data,
    disclaimer:
      "Allow-listed read-only intent router — zero raw SQL generated or executed from natural language.",
  };
}
