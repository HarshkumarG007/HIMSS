import { describe, expect, it } from "vitest";
import {
  assertTokenTransitionAllowed,
  buildQueueEtag,
  computeEtaRangeMinutes,
  computeNextConsecutiveOnsite,
  formatTokenDisplay,
  generateOpaqueTokenAndHash,
  hashOpaqueToken,
  rankWaitingQueue,
  selectQuotaBucket,
  type SlotQuotaState,
  type WaitingQueueItem,
} from "@/lib/queue-policy";
import { DevOnlyStubVerificationProvider } from "@/lib/verification-provider";

const baseSlot: SlotQuotaState = {
  effectiveCapacity: 10,
  onsiteQuota: 5,
  followupQuota: 2,
  remoteQuota: 2, // unallocated shared = 1
  onsiteBooked: 0,
  followupBooked: 0,
  remoteBooked: 0,
  sharedBooked: 0,
  releaseAt: new Date("2026-12-21T04:15:00.000Z"),
};

function tok(
  id: string,
  seq: number,
  priorityBand: WaitingQueueItem["priorityBand"],
  minute: number,
  isEmergency = false
): WaitingQueueItem {
  const ts = new Date(`2026-12-21T03:${String(minute).padStart(2, "0")}:00.000Z`);
  return { id, tokenSeq: seq, priorityBand, isEmergency, checkedInAt: ts, createdAt: ts };
}

describe("Slice B — Pure Queue Policy, Anti-Starvation & Verification Stub", () => {
  it("selects reserved buckets before releaseAt, unallocated shared next, and releases unused quotas after releaseAt", () => {
    const before = new Date("2026-12-21T04:00:00.000Z");
    const after = new Date("2026-12-21T04:15:00.000Z");

    expect(selectQuotaBucket(baseSlot, "KIOSK", "NEW", before)).toBe("ONSITE");
    expect(selectQuotaBucket(baseSlot, "RECEPTION", "FOLLOW_UP", before)).toBe("FOLLOWUP");
    expect(selectQuotaBucket(baseSlot, "REMOTE_GUEST", "NEW", before)).toBe("REMOTE");

    const onsiteFull = { ...baseSlot, onsiteBooked: 5 };
    expect(selectQuotaBucket(onsiteFull, "KIOSK", "NEW", before)).toBe("SHARED");

    const onsiteAndSharedFull = { ...baseSlot, onsiteBooked: 5, sharedBooked: 1 };
    expect(() => selectQuotaBucket(onsiteAndSharedFull, "KIOSK", "NEW", before)).toThrow(
      /quota/i
    );
    // Once releaseAt arrives, unused followup/remote seats roll seamlessly into SHARED
    expect(selectQuotaBucket(onsiteAndSharedFull, "KIOSK", "NEW", after)).toBe("SHARED");

    const completelyFull = {
      ...baseSlot,
      onsiteBooked: 5,
      followupBooked: 2,
      remoteBooked: 2,
      sharedBooked: 1,
    };
    expect(() => selectQuotaBucket(completelyFull, "KIOSK", "NEW", after)).toThrow(/full capacity/i);
  });

  it("enforces ADR-030 anti-starvation fairness (maxConsecutiveOnsite=2) and EMERGENCY override", () => {
    const waiting: WaitingQueueItem[] = [
      tok("w1", 1, "ONSITE", 1),
      tok("w2", 2, "ONSITE", 2),
      tok("w3", 3, "ONSITE", 3),
      tok("f1", 4, "FOLLOW_UP", 4),
      tok("r1", 5, "REMOTE", 5),
      tok("e1", 6, "EMERGENCY", 10, true),
    ];

    const ranked = rankWaitingQueue(waiting, 2, 0);
    expect(ranked.map((t) => t.id)).toEqual(["e1", "w1", "w2", "f1", "w3", "r1"]);

    // Streak tracking: emergency leaves streak untouched; onsite increments; follow-up/remote resets
    expect(computeNextConsecutiveOnsite(1, { isEmergency: true, priorityBand: "EMERGENCY" })).toBe(1);
    expect(computeNextConsecutiveOnsite(1, { isEmergency: false, priorityBand: "ONSITE" })).toBe(2);
    expect(computeNextConsecutiveOnsite(2, { isEmergency: false, priorityBand: "FOLLOW_UP" })).toBe(0);
    expect(computeNextConsecutiveOnsite(2, { isEmergency: false, priorityBand: "REMOTE" })).toBe(0);
  });

  it("validates token transitions, ETA ranges, display formatting, opaque hashes, and ETag generation", () => {
    expect(() => assertTokenTransitionAllowed("ISSUED", "WAITING")).not.toThrow();
    expect(() => assertTokenTransitionAllowed("WAITING", "CALLED")).not.toThrow();
    expect(() => assertTokenTransitionAllowed("COMPLETED", "WAITING")).toThrow();
    expect(() => assertTokenTransitionAllowed("CANCELLED", "CALLED")).toThrow();

    expect(formatTokenDisplay("gen", 1)).toBe("GEN-001");
    expect(formatTokenDisplay("cardio", 42)).toBe("CARDIO-042");

    const eta0 = computeEtaRangeMinutes(0, 600, 5);
    expect(eta0).toEqual({ minMinutes: 5, maxMinutes: 15 });
    const eta4 = computeEtaRangeMinutes(4, 600, 0);
    expect(eta4.minMinutes).toBeLessThan(eta4.maxMinutes);

    const pair = generateOpaqueTokenAndHash(24);
    expect(pair.tokenHash).toBe(hashOpaqueToken(pair.rawToken));
    expect(pair.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(buildQueueEtag("sess_1", 7, "admin")).toBe('W/"q-sess_1-v7-admin"');
  });

  it("DevOnlyStubVerificationProvider is transport-only and echoes caller-generated code only outside prod", async () => {
    const provider = new DevOnlyStubVerificationProvider();
    expect(provider.isDemoStub).toBe(true);
    expect(provider.name).toBe("DEV_ONLY_OTP_TRANSPORT");

    const ch = await provider.deliverOtp({
      challengeId: "chal_test_1",
      phone: "+919876543210",
      code: "739204",
      purpose: "GUEST_BOOKING",
      expiresAt: new Date(Date.now() + 300_000),
      facilityCode: "MAIN",
      idempotencyKey: "otp-dispatch-chal_test_1",
    });
    expect(ch.dispatched).toBe(false);
    expect(ch.isDemoStub).toBe(true);
    expect(ch.devCodeHint).toBe("739204");
  });
});
