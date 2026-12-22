import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CALLED_AUTO_HOLD_MINUTES,
  resolveCalledAutoHoldMinutes,
} from "@/services/queue-service";
import { acceptWaitlistSchema } from "@/validators/clinical-safety";

describe("Batch E3-B — CALLED Auto-Hold Config, Waitlist offerCode Schema & Replay Semantics", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("#15: resolveCalledAutoHoldMinutes defaults safely to 10 and clamps env overrides to [2, 120]", () => {
    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "");
    expect(resolveCalledAutoHoldMinutes()).toBe(DEFAULT_CALLED_AUTO_HOLD_MINUTES);
    expect(DEFAULT_CALLED_AUTO_HOLD_MINUTES).toBe(10);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "0");
    expect(resolveCalledAutoHoldMinutes()).toBe(10);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "1");
    expect(resolveCalledAutoHoldMinutes()).toBe(10);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "15");
    expect(resolveCalledAutoHoldMinutes()).toBe(15);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "999");
    expect(resolveCalledAutoHoldMinutes()).toBe(120);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "abc");
    expect(resolveCalledAutoHoldMinutes()).toBe(10);
  });

  it("#16: acceptWaitlistSchema validates optional opaque offerCode strictly", () => {
    expect(acceptWaitlistSchema.safeParse({}).success).toBe(true);
    expect(
      acceptWaitlistSchema.safeParse({
        idempotencyKey: "wl-accept-key-1234",
        offerCode: "AbCdEfGhIjKlMnOpQrStUvWx",
      }).success
    ).toBe(true);
    expect(acceptWaitlistSchema.safeParse({ offerCode: "short" }).success).toBe(false);
    expect(
      acceptWaitlistSchema.safeParse({ offerCode: "x".repeat(129) }).success
    ).toBe(false);
    expect(acceptWaitlistSchema.safeParse({ extra: true }).success).toBe(false);
  });
});
