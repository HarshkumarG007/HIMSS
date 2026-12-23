import { z } from "zod";

export const SERVICE_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const switchFacilitySchema = z
  .object({
    facilityId: z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  })
  .strict();

export const createRoomSchema = z
  .object({
    departmentId: z.string().trim().min(3).max(64),
    code: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[A-Za-z0-9_-]+$/, "Room code may only contain letters, numbers, '-' or '_'"),
    name: z.string().trim().min(2).max(120),
    capacityPerSlot: z.number().int().min(1).max(200).default(1),
    status: z.enum(["ACTIVE", "MAINTENANCE", "INACTIVE"]).optional(),
  })
  .strict();

export const createResourceSchema = z
  .object({
    departmentId: z.string().trim().min(3).max(64).nullable().optional(),
    code: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[A-Za-z0-9_-]+$/, "Resource code may only contain letters, numbers, '-' or '_'"),
    name: z.string().trim().min(2).max(120),
    kind: z.enum(["ROOM", "EQUIPMENT", "SUPPORT"]),
    maxConcurrent: z.number().int().min(1).max(200).default(1),
    status: z.enum(["ACTIVE", "MAINTENANCE", "INACTIVE"]).optional(),
  })
  .strict();

export const upsertPriorityPolicySchema = z
  .object({
    departmentId: z.string().trim().min(3).max(64).nullable().optional(),
    onsiteQuotaPct: z.number().int().min(0).max(100),
    followupQuotaPct: z.number().int().min(0).max(100),
    remoteQuotaPct: z.number().int().min(0).max(100),
    releaseMinutesBeforeEnd: z.number().int().min(0).max(240).default(15),
    maxConsecutiveOnsite: z.number().int().min(1).max(20).default(2),
    checkInGraceMinutes: z.number().int().min(0).max(180).default(15),
    maxActiveGuestBookingsPerPhone: z.number().int().min(1).max(20).default(2),
    allowOverbooking: z.boolean().default(false),
  })
  .strict()
  .refine(
    (v) => v.onsiteQuotaPct + v.followupQuotaPct + v.remoteQuotaPct <= 100,
    "Channel quota percentages (on-site + follow-up + remote) must not exceed 100%"
  );

const templateBaseSchema = z.object({
  departmentId: z.string().trim().min(3).max(64),
  doctorId: z.string().trim().min(3).max(64),
  roomId: z.string().trim().min(3).max(64).nullable().optional(),
  resourceId: z.string().trim().min(3).max(64).nullable().optional(),
  weekday: z.number().int().min(0).max(6),
  startMinuteLocal: z.number().int().min(0).max(1439),
  endMinuteLocal: z.number().int().min(1).max(1440),
  slotDurationMinutes: z.number().int().min(5).max(240),
  totalPerSlot: z.number().int().min(1).max(200),
  onsiteQuota: z.number().int().min(0).max(200),
  followupQuota: z.number().int().min(0).max(200),
  remoteQuota: z.number().int().min(0).max(200),
  releaseMinutesBeforeEnd: z.number().int().min(0).max(240).default(15),
  active: z.boolean().optional(),
});

export const createScheduleTemplateSchema = templateBaseSchema
  .strict()
  .refine((v) => v.endMinuteLocal > v.startMinuteLocal, {
    message: "End time must be after start time",
  })
  .refine((v) => v.onsiteQuota + v.followupQuota + v.remoteQuota <= v.totalPerSlot, {
    message: "Reserved channel quotas must not exceed totalPerSlot",
  });

export const updateScheduleTemplateSchema = z
  .object({
    roomId: z.string().trim().min(3).max(64).nullable().optional(),
    resourceId: z.string().trim().min(3).max(64).nullable().optional(),
    startMinuteLocal: z.number().int().min(0).max(1439).optional(),
    endMinuteLocal: z.number().int().min(1).max(1440).optional(),
    slotDurationMinutes: z.number().int().min(5).max(240).optional(),
    totalPerSlot: z.number().int().min(1).max(200).optional(),
    onsiteQuota: z.number().int().min(0).max(200).optional(),
    followupQuota: z.number().int().min(0).max(200).optional(),
    remoteQuota: z.number().int().min(0).max(200).optional(),
    releaseMinutesBeforeEnd: z.number().int().min(0).max(240).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const createScheduleExceptionSchema = z
  .object({
    doctorId: z.string().trim().min(3).max(64).nullable().optional(),
    roomId: z.string().trim().min(3).max(64).nullable().optional(),
    resourceId: z.string().trim().min(3).max(64).nullable().optional(),
    serviceDateLocal: z
      .string()
      .trim()
      .regex(SERVICE_DATE_REGEX, "serviceDateLocal must match YYYY-MM-DD"),
    kind: z.enum(["HOLIDAY", "LEAVE", "BLOCK", "OVERRIDE"]),
    startMinuteLocal: z.number().int().min(0).max(1439).nullable().optional(),
    endMinuteLocal: z.number().int().min(1).max(1440).nullable().optional(),
    overrideTotalPerSlot: z.number().int().min(0).max(200).nullable().optional(),
    reason: z.string().trim().min(5).max(300),
  })
  .strict()
  .refine(
    (v) =>
      (v.startMinuteLocal == null && v.endMinuteLocal == null) ||
      (v.startMinuteLocal != null &&
        v.endMinuteLocal != null &&
        v.endMinuteLocal > v.startMinuteLocal),
    { message: "Provide both startMinuteLocal and endMinuteLocal with end > start, or omit both" }
  );

export const generateSlotsSchema = z
  .object({
    startDateLocal: z
      .string()
      .trim()
      .regex(SERVICE_DATE_REGEX, "startDateLocal must match YYYY-MM-DD")
      .optional(),
    days: z.number().int().min(1).max(31).default(14),
    doctorId: z.string().trim().min(3).max(64).optional(),
  })
  .strict();

export const updateSlotInstanceSchema = z
  .object({
    effectiveCapacity: z.number().int().min(0).max(200).optional(),
    onsiteQuota: z.number().int().min(0).max(200).optional(),
    followupQuota: z.number().int().min(0).max(200).optional(),
    remoteQuota: z.number().int().min(0).max(200).optional(),
    status: z.enum(["OPEN", "PAUSED", "CLOSED"]).optional(),
  })
  .strict();

/**
 * Pure helper computing effective capacity and clamped channel quotas without overselling.
 */
export function computeEffectiveSlotQuotas(params: {
  templateTotal: number;
  templateOnsite: number;
  templateFollowup: number;
  templateRemote: number;
  roomCapacity?: number | null;
  resourceCapacity?: number | null;
  overrideTotal?: number | null;
}): {
  effectiveCapacity: number;
  onsiteQuota: number;
  followupQuota: number;
  remoteQuota: number;
} {
  let effectiveCapacity = params.templateTotal;
  if (params.roomCapacity != null) {
    effectiveCapacity = Math.min(effectiveCapacity, params.roomCapacity);
  }
  if (params.resourceCapacity != null) {
    effectiveCapacity = Math.min(effectiveCapacity, params.resourceCapacity);
  }
  if (params.overrideTotal != null) {
    effectiveCapacity = Math.min(effectiveCapacity, params.overrideTotal);
  }
  effectiveCapacity = Math.max(0, effectiveCapacity);

  const requestedSum =
    params.templateOnsite + params.templateFollowup + params.templateRemote;
  if (requestedSum <= effectiveCapacity) {
    return {
      effectiveCapacity,
      onsiteQuota: params.templateOnsite,
      followupQuota: params.templateFollowup,
      remoteQuota: params.templateRemote,
    };
  }
  if (effectiveCapacity === 0 || requestedSum === 0) {
    return { effectiveCapacity, onsiteQuota: 0, followupQuota: 0, remoteQuota: 0 };
  }

  // Scale down proportionally when room/resource/override caps below template quotas
  const scale = effectiveCapacity / requestedSum;
  let onsiteQuota = Math.floor(params.templateOnsite * scale);
  let followupQuota = Math.floor(params.templateFollowup * scale);
  let remoteQuota = Math.floor(params.templateRemote * scale);
  const diff = onsiteQuota + followupQuota + remoteQuota - effectiveCapacity;
  if (diff > 0) {
    remoteQuota = Math.max(0, remoteQuota - diff);
    if (onsiteQuota + followupQuota + remoteQuota > effectiveCapacity) {
      followupQuota = Math.max(0, followupQuota - 1);
    }
    if (onsiteQuota + followupQuota + remoteQuota > effectiveCapacity) {
      onsiteQuota = Math.max(0, onsiteQuota - 1);
    }
  }
  return { effectiveCapacity, onsiteQuota, followupQuota, remoteQuota };
}
