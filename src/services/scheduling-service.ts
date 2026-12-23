import { Prisma, type RoomStatus } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import {
  addLocalDays,
  assertIanaTimezone,
  deriveDepartmentPrefix,
  getLocalDateKey,
  getLocalWeekday,
  localDateTimeToUtc,
} from "@/lib/timezone";
import {
  computeEffectiveSlotQuotas,
  type createResourceSchema,
  type createRoomSchema,
  type createScheduleExceptionSchema,
  type createScheduleTemplateSchema,
  type generateSlotsSchema,
  type updateScheduleTemplateSchema,
  type updateSlotInstanceSchema,
  type upsertPriorityPolicySchema,
} from "@/validators/scheduling";
import type { z } from "zod";

function mapPgError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw conflict("A record with this identifier already exists in this facility", "DUPLICATE_SCHEDULE_RECORD");
  }
  throw error;
}

export async function listDepartments(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.department.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, code: true, name: true, active: true },
    })
  );
}

export async function listRooms(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.room.findMany({
      orderBy: [{ code: "asc" }],
      include: { department: { select: { id: true, code: true, name: true } } },
    })
  );
}

export async function createRoom(
  input: z.infer<typeof createRoomSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const dept = await tx.department.findUnique({
      where: { id: input.departmentId },
      select: { id: true, active: true },
    });
    if (!dept || !dept.active) {
      throw notFound("Active department not found in this facility");
    }
    try {
      const room = await tx.room.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          departmentId: dept.id,
          code: input.code.toUpperCase(),
          name: input.name,
          capacityPerSlot: input.capacityPerSlot,
          status: input.status ?? "ACTIVE",
        },
        include: { department: { select: { id: true, code: true, name: true } } },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "ROOM_CREATED",
          entityType: "Room",
          entityId: room.id,
          details: {
            code: room.code,
            departmentId: room.departmentId,
            capacityPerSlot: room.capacityPerSlot,
          },
        },
      });
      return room;
    } catch (err) {
      mapPgError(err);
    }
  });
}

export async function listResources(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.resource.findMany({
      orderBy: [{ code: "asc" }],
      include: { department: { select: { id: true, code: true, name: true } } },
    })
  );
}

export async function createResource(
  input: z.infer<typeof createResourceSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    if (input.departmentId) {
      const dept = await tx.department.findUnique({
        where: { id: input.departmentId },
        select: { id: true, active: true },
      });
      if (!dept || !dept.active) {
        throw notFound("Active department not found in this facility");
      }
    }
    try {
      const resource = await tx.resource.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          departmentId: input.departmentId ?? null,
          code: input.code.toUpperCase(),
          name: input.name,
          kind: input.kind,
          maxConcurrent: input.maxConcurrent,
          status: input.status ?? "ACTIVE",
        },
        include: { department: { select: { id: true, code: true, name: true } } },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "RESOURCE_CREATED",
          entityType: "Resource",
          entityId: resource.id,
          details: { code: resource.code, kind: resource.kind, maxConcurrent: resource.maxConcurrent },
        },
      });
      return resource;
    } catch (err) {
      mapPgError(err);
    }
  });
}

export async function listPriorityPolicies(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.priorityPolicy.findMany({
      where: { active: true },
      orderBy: [{ departmentId: "asc" }],
      include: { department: { select: { id: true, code: true, name: true } } },
    })
  );
}

export async function upsertPriorityPolicy(
  input: z.infer<typeof upsertPriorityPolicySchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);
  const deptId = input.departmentId ?? null;

  return withTenantTransaction(tenant, async (tx) => {
    if (deptId) {
      const dept = await tx.department.findUnique({
        where: { id: deptId },
        select: { id: true, active: true },
      });
      if (!dept || !dept.active) {
        throw notFound("Active department not found in this facility");
      }
    }

    const existing = await tx.priorityPolicy.findFirst({
      where: { departmentId: deptId, active: true },
      select: { id: true },
    });

    const data = {
      onsiteQuotaPct: input.onsiteQuotaPct,
      followupQuotaPct: input.followupQuotaPct,
      remoteQuotaPct: input.remoteQuotaPct,
      releaseMinutesBeforeEnd: input.releaseMinutesBeforeEnd,
      maxConsecutiveOnsite: input.maxConsecutiveOnsite,
      checkInGraceMinutes: input.checkInGraceMinutes,
      maxActiveGuestBookingsPerPhone: input.maxActiveGuestBookingsPerPhone,
      allowOverbooking: input.allowOverbooking,
    };

    const policy = existing
      ? await tx.priorityPolicy.update({
          where: { id: existing.id },
          data,
          include: { department: { select: { id: true, code: true, name: true } } },
        })
      : await tx.priorityPolicy.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            departmentId: deptId,
            active: true,
            ...data,
          },
          include: { department: { select: { id: true, code: true, name: true } } },
        });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: existing ? "PRIORITY_POLICY_UPDATED" : "PRIORITY_POLICY_CREATED",
        entityType: "PriorityPolicy",
        entityId: policy.id,
        details: { departmentId: deptId, ...data },
      },
    });
    return policy;
  });
}

export async function listScheduleTemplates(actor: AuthenticatedUser, doctorId?: string) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.scheduleTemplate.findMany({
      where: doctorId ? { doctorId } : undefined,
      orderBy: [{ doctorId: "asc" }, { weekday: "asc" }, { startMinuteLocal: "asc" }],
      include: {
        department: { select: { id: true, code: true, name: true } },
        doctor: { select: { id: true, name: true, department: true } },
        room: { select: { id: true, code: true, name: true, capacityPerSlot: true, status: true } },
        resource: { select: { id: true, code: true, name: true, maxConcurrent: true, status: true } },
      },
    })
  );
}

export async function createScheduleTemplate(
  input: z.infer<typeof createScheduleTemplateSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const [dept, doctor, room, resource] = await Promise.all([
      tx.department.findUnique({ where: { id: input.departmentId }, select: { id: true, active: true } }),
      tx.doctor.findUnique({ where: { id: input.doctorId }, select: { id: true, active: true } }),
      input.roomId
        ? tx.room.findUnique({ where: { id: input.roomId }, select: { id: true, status: true } })
        : Promise.resolve(null),
      input.resourceId
        ? tx.resource.findUnique({ where: { id: input.resourceId }, select: { id: true, status: true } })
        : Promise.resolve(null),
    ]);

    if (!dept || !dept.active) throw notFound("Active department not found in this facility");
    if (!doctor || !doctor.active) throw notFound("Active doctor not found in this facility");
    if (input.roomId && !room) throw notFound("Room not found in this facility");
    if (input.resourceId && !resource) throw notFound("Resource not found in this facility");

    try {
      const tpl = await tx.scheduleTemplate.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          departmentId: dept.id,
          doctorId: doctor.id,
          roomId: input.roomId ?? null,
          resourceId: input.resourceId ?? null,
          weekday: input.weekday,
          startMinuteLocal: input.startMinuteLocal,
          endMinuteLocal: input.endMinuteLocal,
          slotDurationMinutes: input.slotDurationMinutes,
          totalPerSlot: input.totalPerSlot,
          onsiteQuota: input.onsiteQuota,
          followupQuota: input.followupQuota,
          remoteQuota: input.remoteQuota,
          releaseMinutesBeforeEnd: input.releaseMinutesBeforeEnd,
          active: input.active ?? true,
          version: 1,
        },
        include: {
          department: { select: { id: true, code: true, name: true } },
          doctor: { select: { id: true, name: true, department: true } },
          room: { select: { id: true, code: true, name: true, capacityPerSlot: true, status: true } },
          resource: { select: { id: true, code: true, name: true, maxConcurrent: true, status: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "SCHEDULE_TEMPLATE_CREATED",
          entityType: "ScheduleTemplate",
          entityId: tpl.id,
          details: {
            doctorId: tpl.doctorId,
            weekday: tpl.weekday,
            totalPerSlot: tpl.totalPerSlot,
            version: tpl.version,
          },
        },
      });
      return tpl;
    } catch (err) {
      mapPgError(err);
    }
  });
}

export async function updateScheduleTemplate(
  id: string,
  input: z.infer<typeof updateScheduleTemplateSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.scheduleTemplate.findUnique({ where: { id } });
    if (!existing) throw notFound("Schedule template not found");

    const nextStart = input.startMinuteLocal ?? existing.startMinuteLocal;
    const nextEnd = input.endMinuteLocal ?? existing.endMinuteLocal;
    const nextTotal = input.totalPerSlot ?? existing.totalPerSlot;
    const nextOnsite = input.onsiteQuota ?? existing.onsiteQuota;
    const nextFollowup = input.followupQuota ?? existing.followupQuota;
    const nextRemote = input.remoteQuota ?? existing.remoteQuota;

    if (nextEnd <= nextStart) {
      throw unprocessable("End time must be after start time");
    }
    if (nextOnsite + nextFollowup + nextRemote > nextTotal) {
      throw unprocessable("Reserved channel quotas must not exceed totalPerSlot");
    }

    if (input.roomId) {
      const room = await tx.room.findUnique({ where: { id: input.roomId }, select: { id: true } });
      if (!room) throw notFound("Room not found in this facility");
    }
    if (input.resourceId) {
      const res = await tx.resource.findUnique({ where: { id: input.resourceId }, select: { id: true } });
      if (!res) throw notFound("Resource not found in this facility");
    }

    try {
      const updated = await tx.scheduleTemplate.update({
        where: { id },
        data: {
          ...(input.roomId !== undefined ? { roomId: input.roomId } : {}),
          ...(input.resourceId !== undefined ? { resourceId: input.resourceId } : {}),
          startMinuteLocal: nextStart,
          endMinuteLocal: nextEnd,
          ...(input.slotDurationMinutes !== undefined
            ? { slotDurationMinutes: input.slotDurationMinutes }
            : {}),
          totalPerSlot: nextTotal,
          onsiteQuota: nextOnsite,
          followupQuota: nextFollowup,
          remoteQuota: nextRemote,
          ...(input.releaseMinutesBeforeEnd !== undefined
            ? { releaseMinutesBeforeEnd: input.releaseMinutesBeforeEnd }
            : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
          version: { increment: 1 },
        },
        include: {
          department: { select: { id: true, code: true, name: true } },
          doctor: { select: { id: true, name: true, department: true } },
          room: { select: { id: true, code: true, name: true, capacityPerSlot: true, status: true } },
          resource: { select: { id: true, code: true, name: true, maxConcurrent: true, status: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "SCHEDULE_TEMPLATE_UPDATED",
          entityType: "ScheduleTemplate",
          entityId: updated.id,
          details: { previousVersion: existing.version, nextVersion: updated.version },
        },
      });
      return updated;
    } catch (err) {
      mapPgError(err);
    }
  });
}

export async function listScheduleExceptions(actor: AuthenticatedUser, dateFrom?: string) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.scheduleException.findMany({
      where: dateFrom ? { serviceDateLocal: { gte: dateFrom } } : undefined,
      orderBy: [{ serviceDateLocal: "asc" }, { createdAt: "desc" }],
      include: {
        doctor: { select: { id: true, name: true } },
        room: { select: { id: true, code: true, name: true } },
        resource: { select: { id: true, code: true, name: true } },
      },
    })
  );
}

export async function createScheduleException(
  input: z.infer<typeof createScheduleExceptionSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    if (input.doctorId) {
      const doc = await tx.doctor.findUnique({ where: { id: input.doctorId }, select: { id: true } });
      if (!doc) throw notFound("Doctor not found in this facility");
    }
    if (input.roomId) {
      const room = await tx.room.findUnique({ where: { id: input.roomId }, select: { id: true } });
      if (!room) throw notFound("Room not found in this facility");
    }
    if (input.resourceId) {
      const res = await tx.resource.findUnique({ where: { id: input.resourceId }, select: { id: true } });
      if (!res) throw notFound("Resource not found in this facility");
    }

    const exception = await tx.scheduleException.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        doctorId: input.doctorId ?? null,
        roomId: input.roomId ?? null,
        resourceId: input.resourceId ?? null,
        serviceDateLocal: input.serviceDateLocal,
        kind: input.kind,
        startMinuteLocal: input.startMinuteLocal ?? null,
        endMinuteLocal: input.endMinuteLocal ?? null,
        overrideTotalPerSlot: input.overrideTotalPerSlot ?? null,
        reason: input.reason,
        createdById: verified.id,
      },
    });

    // Apply closure/pause safely to already-generated slots on that date (never deletes booked rows)
    if (input.kind === "HOLIDAY" || input.kind === "LEAVE" || input.kind === "BLOCK") {
      const whereSlot: Prisma.SlotInstanceWhereInput = {
        serviceDateLocal: input.serviceDateLocal,
        ...(input.doctorId ? { doctorId: input.doctorId } : {}),
        ...(input.roomId ? { roomId: input.roomId } : {}),
        ...(input.resourceId ? { resourceId: input.resourceId } : {}),
      };
      if (input.startMinuteLocal != null && input.endMinuteLocal != null) {
        const fac = await tx.facility.findUniqueOrThrow({
          where: { id: tenant.facilityId },
          select: { timezone: true },
        });
        const tz = assertIanaTimezone(fac.timezone);
        whereSlot.startAt = {
          gte: localDateTimeToUtc(input.serviceDateLocal, input.startMinuteLocal, tz),
          lt: localDateTimeToUtc(input.serviceDateLocal, input.endMinuteLocal, tz),
        };
      }
      await tx.slotInstance.updateMany({
        where: whereSlot,
        data: { status: "CLOSED" },
      });
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "SCHEDULE_EXCEPTION_CREATED",
        entityType: "ScheduleException",
        entityId: exception.id,
        details: {
          kind: exception.kind,
          serviceDateLocal: exception.serviceDateLocal,
          doctorId: exception.doctorId,
          reason: exception.reason,
        },
      },
    });

    return exception;
  });
}

function doesExceptionCoverWindow(
  exc: {
    doctorId: string | null;
    roomId: string | null;
    resourceId: string | null;
    startMinuteLocal: number | null;
    endMinuteLocal: number | null;
  },
  tpl: { doctorId: string; roomId: string | null; resourceId: string | null },
  windowStartMin: number,
  windowEndMin: number
): boolean {
  const scopeMatch =
    (!exc.doctorId || exc.doctorId === tpl.doctorId) &&
    (!exc.roomId || exc.roomId === tpl.roomId) &&
    (!exc.resourceId || exc.resourceId === tpl.resourceId);
  if (!scopeMatch) return false;
  if (exc.startMinuteLocal == null || exc.endMinuteLocal == null) return true;
  return windowStartMin < exc.endMinuteLocal && windowEndMin > exc.startMinuteLocal;
}

/**
 * Idempotent next-N-days schedule generator (ADR-030 A8).
 * Uses the facility's IANA time zone for local service dates and UTC instants for storage.
 * Running twice never creates duplicate SlotInstance/QueueSession rows or overwrites booked slots.
 */
export async function generateSlotsForRange(
  input: z.infer<typeof generateSlotsSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(
    tenant,
    async (tx) => {
      const facility = await tx.facility.findUniqueOrThrow({
        where: { id: tenant.facilityId },
        select: { timezone: true },
      });
      const timeZone = assertIanaTimezone(facility.timezone);
      const startDateLocal = input.startDateLocal ?? getLocalDateKey(new Date(), timeZone);
      const dates: string[] = Array.from({ length: input.days }, (_, idx) =>
        addLocalDays(startDateLocal, idx)
      );

      const [templates, exceptions] = await Promise.all([
        tx.scheduleTemplate.findMany({
          where: {
            active: true,
            ...(input.doctorId ? { doctorId: input.doctorId } : {}),
          },
          include: {
            department: { select: { id: true, code: true } },
            doctor: { select: { id: true, active: true } },
            room: { select: { id: true, capacityPerSlot: true, status: true } },
            resource: { select: { id: true, maxConcurrent: true, status: true } },
          },
        }),
        tx.scheduleException.findMany({
          where: { serviceDateLocal: { in: dates } },
        }),
      ]);

      const slotsToCreate: Prisma.SlotInstanceCreateManyInput[] = [];
      const sessionsToCreate: Prisma.QueueSessionCreateManyInput[] = [];

      for (const dateKey of dates) {
        const weekday = getLocalWeekday(dateKey);
        const dayExceptions = exceptions.filter((e) => e.serviceDateLocal === dateKey);

        for (const tpl of templates) {
          if (tpl.weekday !== weekday || !tpl.doctor.active) continue;

          sessionsToCreate.push({
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            departmentId: tpl.departmentId,
            doctorId: tpl.doctorId,
            roomId: tpl.roomId,
            serviceDateLocal: dateKey,
            timezone: timeZone,
            tokenPrefix: deriveDepartmentPrefix(tpl.department.code),
            avgConsultSeconds: Math.max(60, Math.min(7200, tpl.slotDurationMinutes * 60)),
            status: "OPEN",
          });

          const roomUnavailable =
            tpl.room && (tpl.room.status as RoomStatus) !== "ACTIVE";
          const resourceUnavailable =
            tpl.resource && (tpl.resource.status as RoomStatus) !== "ACTIVE";

          for (
            let min = tpl.startMinuteLocal;
            min + tpl.slotDurationMinutes <= tpl.endMinuteLocal;
            min += tpl.slotDurationMinutes
          ) {
            const winEnd = min + tpl.slotDurationMinutes;
            const matchingExceptions = dayExceptions.filter((exc) =>
              doesExceptionCoverWindow(exc, tpl, min, winEnd)
            );
            const blocked =
              roomUnavailable ||
              resourceUnavailable ||
              matchingExceptions.some((e) =>
                e.kind === "HOLIDAY" || e.kind === "LEAVE" || e.kind === "BLOCK"
              );
            const overrideExc = matchingExceptions.find(
              (e) => e.kind === "OVERRIDE" && e.overrideTotalPerSlot != null
            );

            const quotas = computeEffectiveSlotQuotas({
              templateTotal: tpl.totalPerSlot,
              templateOnsite: tpl.onsiteQuota,
              templateFollowup: tpl.followupQuota,
              templateRemote: tpl.remoteQuota,
              roomCapacity: tpl.room?.capacityPerSlot ?? null,
              resourceCapacity: tpl.resource?.maxConcurrent ?? null,
              overrideTotal: overrideExc?.overrideTotalPerSlot ?? null,
            });

            const startAt = localDateTimeToUtc(dateKey, min, timeZone);
            const endAt = localDateTimeToUtc(dateKey, winEnd, timeZone);
            const releaseAt = new Date(
              Math.max(
                startAt.getTime(),
                endAt.getTime() - tpl.releaseMinutesBeforeEnd * 60_000
              )
            );

            slotsToCreate.push({
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              departmentId: tpl.departmentId,
              doctorId: tpl.doctorId,
              roomId: tpl.roomId,
              resourceId: tpl.resourceId,
              templateId: tpl.id,
              serviceDateLocal: dateKey,
              timezone: timeZone,
              startAt,
              endAt,
              effectiveCapacity: quotas.effectiveCapacity,
              onsiteQuota: quotas.onsiteQuota,
              followupQuota: quotas.followupQuota,
              remoteQuota: quotas.remoteQuota,
              releaseAt,
              status: blocked ? "CLOSED" : "OPEN",
              scheduleVersion: tpl.version,
            });
          }
        }
      }

      const sessionResult =
        sessionsToCreate.length > 0
          ? await tx.queueSession.createMany({ data: sessionsToCreate, skipDuplicates: true })
          : { count: 0 };
      const slotResult =
        slotsToCreate.length > 0
          ? await tx.slotInstance.createMany({ data: slotsToCreate, skipDuplicates: true })
          : { count: 0 };

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "SLOTS_GENERATED",
          entityType: "Facility",
          entityId: tenant.facilityId,
          details: {
            startDateLocal,
            days: input.days,
            timezone: timeZone,
            doctorId: input.doctorId ?? null,
            candidateSlots: slotsToCreate.length,
            createdSlots: slotResult.count,
            skippedSlots: slotsToCreate.length - slotResult.count,
            createdSessions: sessionResult.count,
          },
        },
      });

      return {
        startDateLocal,
        days: input.days,
        timezone: timeZone,
        candidateSlots: slotsToCreate.length,
        createdSlots: slotResult.count,
        skippedSlots: slotsToCreate.length - slotResult.count,
        createdSessions: sessionResult.count,
      };
  });
}

export async function listSlotInstances(
  params: { date?: string; doctorId?: string; departmentId?: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const fac = await tx.facility.findUniqueOrThrow({
      where: { id: tenant.facilityId },
      select: { timezone: true },
    });
    const dateKey =
      params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date.trim())
        ? params.date.trim()
        : getLocalDateKey(new Date(), assertIanaTimezone(fac.timezone));

    const [slots, sessions] = await Promise.all([
      tx.slotInstance.findMany({
        where: {
          serviceDateLocal: dateKey,
          ...(params.doctorId ? { doctorId: params.doctorId } : {}),
          ...(params.departmentId ? { departmentId: params.departmentId } : {}),
        },
        orderBy: [{ startAt: "asc" }, { doctorId: "asc" }],
        include: {
          department: { select: { id: true, code: true, name: true } },
          doctor: { select: { id: true, name: true, department: true } },
          room: { select: { id: true, code: true, name: true } },
          resource: { select: { id: true, code: true, name: true } },
        },
      }),
      tx.queueSession.findMany({
        where: {
          serviceDateLocal: dateKey,
          ...(params.doctorId ? { doctorId: params.doctorId } : {}),
          ...(params.departmentId ? { departmentId: params.departmentId } : {}),
        },
        select: {
          id: true,
          doctorId: true,
          departmentId: true,
          tokenPrefix: true,
          lastTokenSeq: true,
          avgConsultSeconds: true,
          delayMinutes: true,
          version: true,
          status: true,
        },
      }),
    ]);

    return { serviceDateLocal: dateKey, timezone: fac.timezone, slots, sessions };
  });
}

export async function updateSlotInstance(
  id: string,
  input: z.infer<typeof updateSlotInstanceSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const locked = await tx.$queryRaw<
      Array<{
        id: string;
        effectiveCapacity: number;
        onsiteQuota: number;
        followupQuota: number;
        remoteQuota: number;
        onsiteBooked: number;
        followupBooked: number;
        remoteBooked: number;
        sharedBooked: number;
        scheduleVersion: number;
      }>
    >`
      SELECT
        "id", "effectiveCapacity", "onsiteQuota", "followupQuota", "remoteQuota",
        "onsiteBooked", "followupBooked", "remoteBooked", "sharedBooked", "scheduleVersion"
      FROM "SlotInstance"
      WHERE "id" = ${id}
      FOR UPDATE
    `;
    const slot = locked[0];
    if (!slot) throw notFound("Slot instance not found");

    const nextCap = input.effectiveCapacity ?? slot.effectiveCapacity;
    const nextOnsite = input.onsiteQuota ?? slot.onsiteQuota;
    const nextFollowup = input.followupQuota ?? slot.followupQuota;
    const nextRemote = input.remoteQuota ?? slot.remoteQuota;
    const totalBooked =
      slot.onsiteBooked + slot.followupBooked + slot.remoteBooked + slot.sharedBooked;

    if (nextCap < totalBooked) {
      throw conflict(
        `Cannot reduce capacity to ${nextCap}; ${totalBooked} booking(s) already exist`,
        "CAPACITY_BELOW_BOOKED"
      );
    }
    const activeWaitlistOffers = await tx.waitlistEntry.count({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        offeredSlotId: slot.id,
        status: "OFFERED",
        offerExpiresAt: { gt: new Date() },
      },
    });
    if (nextCap < totalBooked + activeWaitlistOffers) {
      throw conflict(
        `Cannot reduce capacity to ${nextCap}; ${totalBooked} booking(s) and ${activeWaitlistOffers} active waitlist offer(s) occupy this slot`,
        "CAPACITY_BELOW_COMMITTED"
      );
    }
    if (nextOnsite + nextFollowup + nextRemote > nextCap) {
      throw unprocessable("Reserved channel quotas must not exceed effectiveCapacity");
    }

    const updated = await tx.slotInstance.update({
      where: { id },
      data: {
        effectiveCapacity: nextCap,
        onsiteQuota: nextOnsite,
        followupQuota: nextFollowup,
        remoteQuota: nextRemote,
        ...(input.status ? { status: input.status } : {}),
        scheduleVersion: { increment: 1 },
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "SLOT_CAPACITY_UPDATED",
        entityType: "SlotInstance",
        entityId: updated.id,
        details: {
          previousCap: slot.effectiveCapacity,
          nextCap,
          totalBooked,
          status: updated.status,
        },
      },
    });
    return updated;
  });
}
