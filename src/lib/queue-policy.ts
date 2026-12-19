import { createHash, randomBytes } from "node:crypto";
import type {
  AppointmentChannel,
  QueuePriorityBand,
  QueueTokenStatus,
  VisitType,
} from "@/generated/prisma/client";
import { conflict, unprocessable } from "./errors";

export type QuotaBucket = "ONSITE" | "FOLLOWUP" | "REMOTE" | "SHARED";

export interface SlotQuotaState {
  effectiveCapacity: number;
  onsiteQuota: number;
  followupQuota: number;
  remoteQuota: number;
  onsiteBooked: number;
  followupBooked: number;
  remoteBooked: number;
  sharedBooked: number;
  releaseAt: Date;
}

export interface WaitingQueueItem {
  id: string;
  tokenSeq: number;
  priorityBand: QueuePriorityBand;
  isEmergency: boolean;
  checkedInAt: Date | null;
  createdAt: Date;
}

export const DEFAULT_MAX_CONSECUTIVE_ONSITE = 2;

export function hashOpaqueToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

export function generateOpaqueTokenAndHash(byteLength = 24): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = randomBytes(byteLength).toString("base64url");
  return {
    rawToken,
    tokenHash: hashOpaqueToken(rawToken),
  };
}

export function hashRequestPayload(payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(payload), "utf8")
    .digest("hex");
}

export function formatTokenDisplay(prefix: string, seq: number): string {
  const clean = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || "OPD";
  return `${clean}-${String(seq).padStart(3, "0")}`;
}

export function resolvePriorityBand(
  channel: AppointmentChannel,
  visitType: VisitType
): QueuePriorityBand {
  if (visitType === "FOLLOW_UP") return "FOLLOW_UP";
  if (channel === "KIOSK" || channel === "RECEPTION") return "ONSITE";
  return "REMOTE";
}

/**
 * Selects the exact quota bucket inside a locked SlotInstance transaction.
 * Before `releaseAt`: enforces channel quotas + unallocated shared pool.
 * At/after `releaseAt`: unused reserved capacity rolls seamlessly into the shared pool.
 */
export function selectQuotaBucket(
  slot: SlotQuotaState,
  channel: AppointmentChannel,
  visitType: VisitType,
  now: Date,
  reservedOffers = 0
): QuotaBucket {
  const totalBooked =
    slot.onsiteBooked +
    slot.followupBooked +
    slot.remoteBooked +
    slot.sharedBooked;
  const safeReservedOffers = Math.max(0, Math.floor(reservedOffers));

  if (totalBooked + safeReservedOffers >= slot.effectiveCapacity) {
    if (safeReservedOffers > 0 && totalBooked < slot.effectiveCapacity) {
      throw conflict(
        "Remaining slot capacity is temporarily held for an active waitlist offer",
        "SLOT_RESERVED_FOR_WAITLIST"
      );
    }
    throw conflict("Selected slot is at full capacity", "SLOT_FULL");
  }

  const preferred: QuotaBucket =
    visitType === "FOLLOW_UP"
      ? "FOLLOWUP"
      : channel === "KIOSK" || channel === "RECEPTION"
        ? "ONSITE"
        : "REMOTE";

  const reservedTotal =
    slot.onsiteQuota + slot.followupQuota + slot.remoteQuota;
  const unallocatedShared = Math.max(0, slot.effectiveCapacity - reservedTotal - safeReservedOffers);
  const released = now.getTime() >= slot.releaseAt.getTime();

  const preferredHasRoom =
    (preferred === "ONSITE" && slot.onsiteBooked < slot.onsiteQuota) ||
    (preferred === "FOLLOWUP" && slot.followupBooked < slot.followupQuota) ||
    (preferred === "REMOTE" && slot.remoteBooked < slot.remoteQuota);

  if (preferredHasRoom) {
    return preferred;
  }

  if (released || slot.sharedBooked < unallocatedShared) {
    return "SHARED";
  }

  throw conflict(
    `Reserved ${preferred.toLowerCase()} quota for this slot is full until unused seats release`,
    "SLOT_CHANNEL_FULL"
  );
}

function compareByWaitAge(a: WaitingQueueItem, b: WaitingQueueItem): number {
  const aTime = (a.checkedInAt ?? a.createdAt).getTime();
  const bTime = (b.checkedInAt ?? b.createdAt).getTime();
  if (aTime !== bTime) return aTime - bTime;
  return a.tokenSeq - b.tokenSeq;
}

/**
 * Deterministic Hybrid Priority Queue ordering with ADR-030 anti-starvation fairness:
 *  1. Human-escalated EMERGENCY tokens always go first (FIFO by wait age).
 *  2. If `consecutiveOnsiteServed >= maxConsecutiveOnsite` and any FOLLOW_UP/REMOTE token
 *     is waiting, the longest-waiting FOLLOW_UP/REMOTE token jumps ahead of ONSITE.
 *  3. Otherwise: ONSITE -> FOLLOW_UP -> REMOTE (each ordered FIFO by wait age / tokenSeq).
 */
export function rankWaitingQueue<T extends WaitingQueueItem>(
  waiting: readonly T[],
  maxConsecutiveOnsite: number,
  initialConsecutiveOnsiteServed: number
): T[] {
  const cap = Math.max(1, maxConsecutiveOnsite);
  const emergencies = waiting.filter((t) => t.isEmergency || t.priorityBand === "EMERGENCY").sort(compareByWaitAge);
  const onsite = waiting
    .filter((t) => !t.isEmergency && t.priorityBand === "ONSITE")
    .sort(compareByWaitAge);
  const nonOnsite = waiting
    .filter((t) => !t.isEmergency && (t.priorityBand === "FOLLOW_UP" || t.priorityBand === "REMOTE"))
    .sort((a, b) => {
      const waitCmp = compareByWaitAge(a, b);
      if (waitCmp !== 0) return waitCmp;
      if (a.priorityBand !== b.priorityBand) {
        return a.priorityBand === "FOLLOW_UP" ? -1 : 1;
      }
      return 0;
    });

  const ordered: T[] = [...emergencies];
  let streak = Math.max(0, initialConsecutiveOnsiteServed);
  let oi = 0;
  let ni = 0;

  while (oi < onsite.length || ni < nonOnsite.length) {
    const pickNonOnsite =
      oi >= onsite.length || (ni < nonOnsite.length && streak >= cap);

    if (pickNonOnsite) {
      ordered.push(nonOnsite[ni++]);
      streak = 0;
    } else {
      ordered.push(onsite[oi++]);
      streak += 1;
    }
  }

  return ordered;
}

export function computeNextConsecutiveOnsite(
  currentStreak: number,
  calledToken: { isEmergency: boolean; priorityBand: QueuePriorityBand }
): number {
  if (calledToken.isEmergency || calledToken.priorityBand === "EMERGENCY") {
    return currentStreak;
  }
  if (calledToken.priorityBand === "ONSITE") {
    return currentStreak + 1;
  }
  return 0;
}

export function computeEtaRangeMinutes(
  aheadCount: number,
  avgConsultSeconds: number,
  delayMinutes: number
): { minMinutes: number; maxMinutes: number } {
  const safeAhead = Math.max(0, aheadCount);
  const safeAvgSec = Math.max(60, Math.min(7200, avgConsultSeconds));
  const safeDelay = Math.max(0, delayMinutes);
  if (safeAhead === 0) {
    return { minMinutes: safeDelay, maxMinutes: safeDelay + Math.ceil(safeAvgSec / 60) };
  }
  const baseMinutes = (safeAhead * safeAvgSec) / 60 + safeDelay;
  const minMinutes = Math.max(0, Math.floor(baseMinutes * 0.8));
  const maxMinutes = Math.max(minMinutes + 5, Math.ceil(baseMinutes * 1.25) + 5);
  return { minMinutes, maxMinutes };
}

export const ALLOWED_TOKEN_TRANSITIONS: Record<QueueTokenStatus, readonly QueueTokenStatus[]> = {
  ISSUED: ["CHECKED_IN", "WAITING", "NO_SHOW", "CANCELLED"],
  CHECKED_IN: ["WAITING", "ON_HOLD", "NO_SHOW", "CANCELLED"],
  WAITING: ["CALLED", "ON_HOLD", "NO_SHOW", "CANCELLED"],
  CALLED: ["IN_CONSULTATION", "ON_HOLD", "NO_SHOW", "CANCELLED"],
  IN_CONSULTATION: ["COMPLETED", "ON_HOLD"],
  ON_HOLD: ["WAITING", "CALLED", "NO_SHOW", "CANCELLED"],
  COMPLETED: [],
  NO_SHOW: [],
  CANCELLED: [],
};

export function assertTokenTransitionAllowed(
  from: QueueTokenStatus,
  to: QueueTokenStatus
): void {
  if (!ALLOWED_TOKEN_TRANSITIONS[from].includes(to)) {
    throw unprocessable(
      `Invalid queue token transition from ${from} to ${to}`,
      "INVALID_TOKEN_TRANSITION"
    );
  }
}

export function isReleasableTerminalStatus(status: QueueTokenStatus): boolean {
  return status === "CANCELLED" || status === "NO_SHOW";
}

export function buildQueueEtag(sessionId: string, version: number, scope: string): string {
  return `W/"q-${sessionId}-v${version}-${scope}"`;
}
