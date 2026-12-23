import { describe, expect, it } from "vitest";
import {
  computeEffectiveSlotQuotas,
  createScheduleExceptionSchema,
  createScheduleTemplateSchema,
  upsertPriorityPolicySchema,
} from "@/validators/scheduling";

describe("Slice A — Scheduling Validators & Quota Calculation", () => {
  it("enforces PriorityPolicy bounds including ADR-030 default maxConsecutiveOnsite=2", () => {
    const valid = upsertPriorityPolicySchema.parse({
      onsiteQuotaPct: 50,
      followupQuotaPct: 25,
      remoteQuotaPct: 25,
    });
    expect(valid.maxConsecutiveOnsite).toBe(2);
    expect(valid.allowOverbooking).toBe(false);

    expect(() =>
      upsertPriorityPolicySchema.parse({
        onsiteQuotaPct: 60,
        followupQuotaPct: 30,
        remoteQuotaPct: 20,
      })
    ).toThrow(/must not exceed 100%/);

    expect(() =>
      upsertPriorityPolicySchema.parse({
        onsiteQuotaPct: 50,
        followupQuotaPct: 25,
        remoteQuotaPct: 25,
        maxConsecutiveOnsite: 0,
      })
    ).toThrow();
  });

  it("validates recurring ScheduleTemplate quota sums and minute windows", () => {
    expect(() =>
      createScheduleTemplateSchema.parse({
        departmentId: "dep_general",
        doctorId: "doc_1",
        weekday: 1,
        startMinuteLocal: 600,
        endMinuteLocal: 540,
        slotDurationMinutes: 30,
        totalPerSlot: 15,
        onsiteQuota: 8,
        followupQuota: 4,
        remoteQuota: 3,
      })
    ).toThrow(/End time must be after start time/);

    expect(() =>
      createScheduleTemplateSchema.parse({
        departmentId: "dep_general",
        doctorId: "doc_1",
        weekday: 1,
        startMinuteLocal: 540,
        endMinuteLocal: 780,
        slotDurationMinutes: 30,
        totalPerSlot: 10,
        onsiteQuota: 8,
        followupQuota: 4,
        remoteQuota: 3,
      })
    ).toThrow(/must not exceed totalPerSlot/);
  });

  it("computes effective capacity as min(template, room, resource, override) and scales quotas safely", () => {
    expect(
      computeEffectiveSlotQuotas({
        templateTotal: 15,
        templateOnsite: 8,
        templateFollowup: 4,
        templateRemote: 3,
        roomCapacity: 10,
        resourceCapacity: 20,
      })
    ).toEqual({
      effectiveCapacity: 10,
      onsiteQuota: 5,
      followupQuota: 2,
      remoteQuota: 2,
    });

    expect(
      computeEffectiveSlotQuotas({
        templateTotal: 15,
        templateOnsite: 8,
        templateFollowup: 4,
        templateRemote: 3,
        overrideTotal: 0,
      })
    ).toEqual({
      effectiveCapacity: 0,
      onsiteQuota: 0,
      followupQuota: 0,
      remoteQuota: 0,
    });
  });

  it("requires paired start/end minutes or both omitted on ScheduleException", () => {
    expect(() =>
      createScheduleExceptionSchema.parse({
        serviceDateLocal: "2026-12-25",
        kind: "HOLIDAY",
        startMinuteLocal: 540,
        reason: "Partial day missing end",
      })
    ).toThrow();

    expect(
      createScheduleExceptionSchema.parse({
        serviceDateLocal: "2026-12-25",
        kind: "HOLIDAY",
        reason: "National Holiday",
      }).kind
    ).toBe("HOLIDAY");
  });
});
