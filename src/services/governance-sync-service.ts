import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { conflict, forbidden, notFound } from "@/lib/errors";
import { isDemoExternalDispatchBlocked } from "@/lib/reality/demo-enforcement";
import type { z } from "zod";
import type {
  createBreakGlassSchema,
  createDpdpRequestSchema,
  createOutboxEventSchema,
  decideBreakGlassSchema,
  resolveFieldDraftSchema,
  submitFieldDraftSchema,
  transitionDpdpRequestSchema,
} from "@/validators/complete-prototype";

function sha256Canonical(v: unknown): string {
  return createHash("sha256").update(JSON.stringify(v), "utf8").digest("hex");
}

function makeRef(prefix: string): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export async function listFieldDrafts(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "field_drafts:write");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.fieldDraftSubmission.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        submittedBy: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
  );
}

export async function submitFieldDraft(
  input: z.infer<typeof submitFieldDraftSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "field_drafts:write");
  const tenant = requireTenantContext(verified);
  const payloadSha256 = sha256Canonical(input.payloadJson);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.fieldDraftSubmission.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        clientDraftId: input.clientDraftId,
      },
    });
    if (existing) {
      if (existing.payloadSha256 === payloadSha256) return existing;
      throw conflict("clientDraftId already submitted with a different payload", "DRAFT_IDEMPOTENCY_CONFLICT");
    }

    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, updatedAt: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");

    const priorCount = await tx.fieldDraftSubmission.count({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, patientId: patient.id, kind: input.kind },
    });
    const hasConflict = input.baseVersion < priorCount + 1;
    const row = await tx.fieldDraftSubmission.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        clientDraftId: input.clientDraftId,
        patientId: patient.id,
        kind: input.kind,
        baseVersion: input.baseVersion,
        payloadJson: input.payloadJson as Prisma.InputJsonValue,
        payloadSha256,
        status: hasConflict ? "CONFLICT" : "SYNCED",
        conflictReason: hasConflict
          ? `Base version ${input.baseVersion} lags behind server revision ${priorCount + 1}; manual review required.`
          : null,
        submittedById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: hasConflict ? "FIELD_DRAFT_CONFLICT" : "FIELD_DRAFT_SYNCED",
        entityType: "FieldDraftSubmission",
        entityId: row.id,
        details: { kind: input.kind, baseVersion: input.baseVersion },
      },
    });
    return row;
  });
}

export async function resolveFieldDraftConflict(
  id: string,
  input: z.infer<typeof resolveFieldDraftSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "field_drafts:write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const draft = await tx.fieldDraftSubmission.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!draft) throw notFound("Field draft not found");
    if (draft.status !== "CONFLICT") {
      throw conflict("Only CONFLICT drafts can be resolved", "DRAFT_NOT_IN_CONFLICT");
    }
    const status = input.action === "MERGE" ? "RESOLVED_MERGED" : "RESOLVED_DISCARDED";
    const updated = await tx.fieldDraftSubmission.update({
      where: { id: draft.id },
      data: {
        status,
        resolutionNote: input.resolutionNote,
        resolvedById: verified.id,
        resolvedAt: new Date(),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "FIELD_DRAFT_RESOLVED",
        entityType: "FieldDraftSubmission",
        entityId: draft.id,
        details: { action: input.action },
      },
    });
    return updated;
  });
}

export async function listDpdpRequests(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "dpdp:requests_manage");
  const tenant = requireTenantContext(verified);
  // Zero clinical chart text returned — only patient opaque ID / UHID + request metadata!
  return withTenantRead(tenant, (tx) =>
    tx.dataPrincipalRequest.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: {
        id: true,
        requestNumber: true,
        patientId: true,
        patient: { select: { uhid: true } },
        requestType: true,
        status: true,
        summary: true,
        retentionOverride: true,
        retentionReason: true,
        resolutionSummary: true,
        dueAt: true,
        completedAt: true,
        createdAt: true,
      },
      orderBy: { dueAt: "asc" },
      take: 100,
    })
  );
}

export async function createDpdpRequest(
  input: z.infer<typeof createDpdpRequestSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "dpdp:requests_manage");
  const tenant = requireTenantContext(verified);
  const dueAt = new Date(Date.now() + input.dueDays * 86_400_000);
  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    const row = await tx.dataPrincipalRequest.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        requestNumber: makeRef("DPDP"),
        patientId: patient.id,
        requestType: input.requestType,
        summary: input.summary,
        dueAt,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "DPDP_REQUEST_CREATED",
        entityType: "DataPrincipalRequest",
        entityId: row.id,
        details: { requestType: input.requestType },
      },
    });
    return row;
  });
}

export async function transitionDpdpRequest(
  id: string,
  input: z.infer<typeof transitionDpdpRequestSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "dpdp:requests_manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const req = await tx.dataPrincipalRequest.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!req) throw notFound("DPDP request not found");
    if (req.requestType === "ERASURE" && input.status === "COMPLETED") {
      throw conflict(
        "Clinical records cannot be silently erased automatically; use REJECTED_RETENTION_LAW with statutory reason or counsel-approved anonymization.",
        "ERASURE_REQUIRES_RETENTION_REVIEW"
      );
    }
    if (input.retentionOverride && (!input.retentionReason || input.retentionReason.trim().length < 10)) {
      throw conflict("Retention override requires a statutory reason (>= 10 characters)", "RETENTION_REASON_REQUIRED");
    }
    const updated = await tx.dataPrincipalRequest.update({
      where: { id: req.id },
      data: {
        status: input.status,
        retentionOverride: input.retentionOverride,
        retentionReason: input.retentionReason ?? null,
        resolutionSummary: input.resolutionSummary,
        processedById: verified.id,
        completedAt: input.status === "IN_REVIEW" ? null : new Date(),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "DPDP_REQUEST_UPDATED",
        entityType: "DataPrincipalRequest",
        entityId: req.id,
        details: { status: input.status, retentionOverride: input.retentionOverride },
      },
    });
    return updated;
  });
}

export async function listBreakGlassRequests(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "hic:mh_grant_manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.breakGlassRequest.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: {
        id: true,
        patientId: true,
        patient: { select: { uhid: true } },
        scope: true,
        justification: true,
        status: true,
        requestedById: true,
        approvedById: true,
        decisionNote: true,
        expiresAt: true,
        decidedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
  );
}

export async function createBreakGlassRequest(
  input: z.infer<typeof createBreakGlassSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "hic:mh_grant_manage");
  const tenant = requireTenantContext(verified);
  const expiresAt = new Date(Date.now() + input.ttlHours * 3_600_000);
  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    const row = await tx.breakGlassRequest.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: patient.id,
        scope: input.scope,
        justification: input.justification,
        requestedById: verified.id,
        expiresAt,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "BREAK_GLASS_REQUESTED",
        entityType: "BreakGlassRequest",
        entityId: row.id,
        details: { scope: input.scope, ttlHours: input.ttlHours },
      },
    });
    return row;
  });
}

export async function decideBreakGlassRequest(
  id: string,
  input: z.infer<typeof decideBreakGlassSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "hic:mh_grant_manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const req = await tx.breakGlassRequest.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!req) throw notFound("Break-glass request not found");
    if (req.status !== "PENDING_SECOND_APPROVAL") {
      throw conflict("Break-glass request already decided", "BREAK_GLASS_DECIDED");
    }
    if (input.decision === "APPROVED" && req.requestedById === verified.id) {
      throw forbidden("Dual-approval policy forbids self-approving your own break-glass request");
    }
    const updated = await tx.breakGlassRequest.update({
      where: { id: req.id },
      data: {
        status: input.decision,
        approvedById: verified.id,
        decisionNote: input.decisionNote,
        decidedAt: new Date(),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: `BREAK_GLASS_${input.decision}`,
        entityType: "BreakGlassRequest",
        entityId: req.id,
        details: { requesterId: req.requestedById, approverId: verified.id },
      },
    });
    return updated;
  });
}

export async function listOutboxEvents(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "outbox:manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.integrationOutboxEvent.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
  );
}

export async function enqueueOutboxEvent(
  input: z.infer<typeof createOutboxEventSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "outbox:manage");
  const tenant = requireTenantContext(verified);
  const blocked = isDemoExternalDispatchBlocked();
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.integrationOutboxEvent.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (existing) return existing;
    const row = await tx.integrationOutboxEvent.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        adapter: input.adapter,
        eventType: input.eventType,
        entityType: input.entityType,
        entityId: input.entityId,
        idempotencyKey: input.idempotencyKey,
        payloadJson: input.payloadJson as Prisma.InputJsonValue,
        status: blocked ? "DEMO_NOOP" : "PENDING",
        lastError: blocked ? "Outbound external dispatch blocked in DEMO/Preview mode" : null,
        processedAt: blocked ? new Date() : null,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "OUTBOX_EVENT_ENQUEUED",
        entityType: "IntegrationOutboxEvent",
        entityId: row.id,
        details: { adapter: input.adapter, status: row.status },
      },
    });
    return row;
  });
}
