import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api-response";
import {
  CompositeNotificationProvider,
  WhatsAppBusinessAdapter,
  formatProviderRecipientPhone,
} from "@/lib/notification-provider";
import { normalizeCanonicalPhone } from "@/lib/patient-identity";
import { selectQuotaBucket, type SlotQuotaState } from "@/lib/queue-policy";
import { guestOtpRequestSchema } from "@/validators/patient-access";

const baseSlot: SlotQuotaState = {
  effectiveCapacity: 5,
  onsiteQuota: 3,
  followupQuota: 1,
  remoteQuota: 1,
  onsiteBooked: 2,
  followupBooked: 1,
  remoteBooked: 1,
  sharedBooked: 0,
  releaseAt: new Date("2020-01-01T00:00:00.000Z"),
};

describe("Batch E2 — Queue Reservation, Notification Adapters, Cron & Hygiene Regressions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("E-H06: selectQuotaBucket holds active waitlist offer capacity and blocks oversell", () => {
    const now = new Date("2026-12-20T05:00:00.000Z");
    // 4 booked of 5 capacity, 0 waitlist offers -> allows 5th seat
    expect(selectQuotaBucket(baseSlot, "KIOSK", "NEW", now, 0)).toBe("ONSITE");
    // 4 booked of 5 capacity, 1 active waitlist offer -> blocks 5th seat
    let caught: unknown;
    try {
      selectQuotaBucket(baseSlot, "KIOSK", "NEW", now, 1);
    } catch (e) {
      caught = e;
    }
    expect(caught).toMatchObject({ statusCode: 409, code: "SLOT_RESERVED_FOR_WAITLIST" });
  });

  it("E-H10: formats E.164 per channel, omits Idempotency-Key on Meta WhatsApp, enforces HTTPS, and routes reconcileStatus strictly by channel", async () => {
    expect(formatProviderRecipientPhone("9876543210", "SMS")).toBe("+919876543210");
    expect(formatProviderRecipientPhone("00919876543210", "WHATSAPP")).toBe("919876543210");
    expect(formatProviderRecipientPhone("09876543210", "WHATSAPP")).toBe("919876543210");

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("WHATSAPP_API_URL", "http://insecure.example/v21");
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "test_token_123");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "123456");
    vi.stubEnv("WHATSAPP_TEMPLATE_MAP_JSON", '{"BOOKING_CONFIRMED":"appt_conf"}');
    const wa = new WhatsAppBusinessAdapter();
    const insecureRes = await wa.enqueue({
      channel: "WHATSAPP",
      recipientMasked: "***3210",
      recipientPhone: "9876543210",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-001",
      facilityCode: "MAIN",
      idempotencyKey: "wa-1",
    });
    expect(insecureRes.queued).toBe(false);
    expect(insecureRes.error).toMatch(/https:\/\//i);

    vi.stubEnv("WHATSAPP_API_URL", "https://graph.example.com/v21.0");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [{ id: "wamid_1" }] }), { status: 200 })
    );
    const okRes = await wa.enqueue({
      channel: "WHATSAPP",
      recipientMasked: "***3210",
      recipientPhone: "9876543210",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-001",
      facilityCode: "MAIN",
      idempotencyKey: "wa-1",
    });
    expect(okRes.queued).toBe(true);
    const [, init] = fetchSpy.mock.calls[0];
    expect((init?.headers as Record<string, string>)["Idempotency-Key"]).toBeUndefined();
    expect(JSON.parse(String(init?.body)).to).toBe("919876543210");

    const smsReconcile = vi.fn(async () => ({ status: "DELIVERED" as const }));
    const waReconcile = vi.fn(async () => ({ status: "SENT" as const }));
    const comp = new CompositeNotificationProvider({
      sms: { name: "SMS", isDemoStub: false, enqueue: vi.fn(), reconcileStatus: smsReconcile },
      whatsapp: { name: "WA", isDemoStub: false, enqueue: vi.fn(), reconcileStatus: waReconcile },
    });
    expect(await comp.reconcileStatus("wamid_1", "WHATSAPP")).toEqual({ status: "SENT" });
    expect(smsReconcile).not.toHaveBeenCalled();
    expect(waReconcile).toHaveBeenCalledWith("wamid_1", "WHATSAPP");
    expect((await comp.reconcileStatus("x_1")).status).toBe("PENDING");
  });

  it("E-H11: /api/cron/waitlist-expire exports maxDuration=60 and returns 503 on total failure / 207 on partial failure", async () => {
    vi.stubEnv("CRON_SECRET", "super-secret-cron-token-12345");
    vi.resetModules();
    const wlMod = await import("@/services/waitlist-service");
    const spy = vi.spyOn(wlMod, "runScheduledWaitlistExpiryAllFacilities");
    const cronRoute = await import("@/app/api/cron/waitlist-expire/route");
    expect(cronRoute.maxDuration).toBe(60);

    const makeReq = () =>
      new NextRequest("http://localhost:3000/api/cron/waitlist-expire", {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-cron-token-12345" },
      });

    spy.mockResolvedValueOnce({
      facilitiesScanned: 2,
      facilitiesFailed: 2,
      expiredCount: 0,
      failedCount: 0,
      deadLetteredCount: 0,
      skippedLocked: 0,
      notificationsProcessed: 0,
      notificationsReconciled: 0,
    });
    expect((await cronRoute.POST(makeReq())).status).toBe(503);

    spy.mockResolvedValueOnce({
      facilitiesScanned: 2,
      facilitiesFailed: 1,
      expiredCount: 1,
      failedCount: 0,
      deadLetteredCount: 0,
      skippedLocked: 0,
      notificationsProcessed: 0,
      notificationsReconciled: 0,
    });
    expect((await cronRoute.POST(makeReq())).status).toBe(207);
  });

  it("E-M03: normalizes Indian exit/trunk-prefix phone variants identically and rejects punctuation-only phones", () => {
    expect(normalizeCanonicalPhone("00919876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("+0919876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("+91-09876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("009876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("9876543210")).toBe("9876543210");
    expect(
      guestOtpRequestSchema.safeParse({ facilityCode: "MAIN", phone: "-------" }).success
    ).toBe(false);
    expect(
      guestOtpRequestSchema.safeParse({ facilityCode: "MAIN", phone: "9876543210" }).success
    ).toBe(true);
  });

  it("E-M16 & E-M09: handleApiError strips raw exception messages from logs and OTP purge script defaults to dry-run", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = handleApiError(new Error("Sensitive patient phone 9876543210 in SQL fragment"));
    expect(res.status).toBe(500);
    const logged = JSON.stringify(errSpy.mock.calls);
    expect(logged).not.toContain("9876543210");
    expect(logged).not.toContain("SQL fragment");

    const purgeSrc = fs.readFileSync(
      path.join(process.cwd(), "scripts/purge-expired-otps.ts"),
      "utf8"
    );
    expect(purgeSrc).toContain("--execute");
    expect(purgeSrc).toContain("DRY-RUN");
  });
});
