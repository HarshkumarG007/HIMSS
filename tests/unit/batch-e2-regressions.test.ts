import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api-response";
import {
  CompositeNotificationProvider,
  WhatsAppBusinessAdapter,
  assertSafeGatewayUrl,
  formatProviderRecipientPhone,
  getNotificationProvider,
} from "@/lib/notification-provider";
import { normalizeCanonicalPhone } from "@/lib/patient-identity";
import { selectQuotaBucket, type SlotQuotaState } from "@/lib/queue-policy";
import { phoneSchema as commonPhoneSchema } from "@/validators/common";
import {
  NOTIFICATION_CONSENT_SOURCES,
  canonicalIndianMobileSchema,
  consentSourceSchema,
  guestOtpRequestSchema,
} from "@/validators/patient-access";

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
    expect(formatProviderRecipientPhone("0919876543210", "SMS")).toBe("+919876543210");
    expect(formatProviderRecipientPhone("9109876543210", "WHATSAPP")).toBe("919876543210");
    expect(formatProviderRecipientPhone("-------", "SMS")).toBe("");
    expect(() => assertSafeGatewayUrl("https://user:pass@sms.example.com/send")).toThrow(/credentials/i);

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMS_DLT_API_URL", "");
    vi.stubEnv("SMS_DLT_API_KEY", "partial_key_without_url");
    vi.stubEnv("WHATSAPP_API_URL", "");
    const partialProv = getNotificationProvider();
    expect(partialProv.isDemoStub).toBe(false);
    const partialRes = await partialProv.enqueue({
      channel: "SMS",
      recipientMasked: "***3210",
      recipientPhone: "9876543210",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-001",
      facilityCode: "MAIN",
    });
    expect(partialRes).toMatchObject({ queued: false, providerStatus: "REJECTED" });
    vi.stubEnv("SMS_DLT_API_KEY", "");

    // E-H10 (Track 3): all 11 vars unset in production MUST fail closed (never silent DEMO_NOOP)
    for (const k of [
      "SMS_DLT_API_URL",
      "SMS_DLT_STATUS_URL",
      "SMS_DLT_API_KEY",
      "SMS_DLT_ENTITY_ID",
      "SMS_DLT_SENDER_ID",
      "SMS_DLT_TEMPLATE_MAP_JSON",
      "WHATSAPP_API_URL",
      "WHATSAPP_STATUS_URL",
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_PHONE_NUMBER_ID",
      "WHATSAPP_TEMPLATE_MAP_JSON",
      "ALLOW_DEMO_NOTIFICATIONS",
    ]) {
      vi.stubEnv(k, "");
    }
    const unconfiguredProd = getNotificationProvider();
    expect(unconfiguredProd.isDemoStub).toBe(false);
    expect(unconfiguredProd.name).toBe("UNCONFIGURED_NOTIFIER");
    expect(
      await unconfiguredProd.enqueue({
        channel: "SMS",
        recipientMasked: "***3210",
        recipientPhone: "9876543210",
        template: "BOOKING_CONFIRMED",
        tokenDisplay: "GEN-001",
        facilityCode: "MAIN",
      })
    ).toMatchObject({
      queued: false,
      isDemoStub: false,
      providerStatus: "REJECTED",
      error: "NOTIFICATION_PROVIDER_NOT_CONFIGURED",
    });

    // Explicit opt-in enables DEMO_NOOP in production synthetic demos
    vi.stubEnv("ALLOW_DEMO_NOTIFICATIONS", "true");
    const optedInDemo = getNotificationProvider();
    expect(optedInDemo.isDemoStub).toBe(true);
    expect(optedInDemo.name).toBe("DEMO_NOOP_NOTIFIER");
    vi.stubEnv("ALLOW_DEMO_NOTIFICATIONS", "");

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
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "../../evil");
    const badIdRes = await wa.enqueue({
      channel: "WHATSAPP",
      recipientMasked: "***3210",
      recipientPhone: "9876543210",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-001",
      facilityCode: "MAIN",
    });
    expect(badIdRes.queued).toBe(false);
    expect(badIdRes.error).toMatch(/phone number ID/i);

    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "123456");
    vi.stubEnv("WHATSAPP_STATUS_URL", "https://wa-status.example.com/status");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ messages: [{ id: "wamid_1" }] }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "FAILED", error: "Failed for 9876543210: carrier error" }),
          { status: 200 }
        )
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
    const recRes = await wa.reconcileStatus("wamid_1");
    expect(recRes).toEqual({ status: "FAILED", lastError: "FAILED" });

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
      deadlineExceeded: false,
      expiredCount: 0,
      failedCount: 0,
      deadLetteredCount: 0,
      skippedLocked: 0,
      calledTokensHeld: 0,
      notificationsProcessed: 0,
      notificationsReconciled: 0,
    });
    expect((await cronRoute.POST(makeReq())).status).toBe(503);

    spy.mockResolvedValueOnce({
      facilitiesScanned: 2,
      facilitiesFailed: 1,
      deadlineExceeded: false,
      expiredCount: 1,
      failedCount: 0,
      deadLetteredCount: 0,
      skippedLocked: 0,
      calledTokensHeld: 0,
      notificationsProcessed: 0,
      notificationsReconciled: 0,
    });
    expect((await cronRoute.POST(makeReq())).status).toBe(207);
  });

  it("E-M03: normalizes Indian exit/trunk-prefix phone variants identically and rejects punctuation-only phones", () => {
    expect(normalizeCanonicalPhone("00919876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("009109876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("+0919876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("09109876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("91009876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("9109876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("+91-09876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("009876543210")).toBe("9876543210");
    expect(normalizeCanonicalPhone("9876543210")).toBe("9876543210");
    expect(
      guestOtpRequestSchema.safeParse({ facilityCode: "MAIN", phone: "-------" }).success
    ).toBe(false);
    expect(commonPhoneSchema.safeParse("-------").success).toBe(false);
    expect(commonPhoneSchema.safeParse("9876543210").success).toBe(true);
    expect(consentSourceSchema.safeParse("Desk call 9876543210").success).toBe(false);
    expect(consentSourceSchema.safeParse("RECEPTION_OPT_IN").success).toBe(true);
    expect(
      guestOtpRequestSchema.safeParse({ facilityCode: "MAIN", phone: "9876543210" }).success
    ).toBe(true);
  });

  it("E-H09 (E2.2): consentSourceSchema enforces strict allowlist enum and canonicalIndianMobileSchema accepts only bare 10-digit [6-9] numbers", () => {
    for (const allowed of NOTIFICATION_CONSENT_SOURCES) {
      expect(consentSourceSchema.safeParse(allowed).success).toBe(true);
    }
    const invalidSources = [
      "",
      "RECEPTION_OPT_IN ",
      " RECEPTION_OPT_IN",
      "reception_opt_in",
      "CUSTOM_SOURCE",
      "9876543210",
      "987-654-3210",
      "987 654 3210",
      "+91 98765 43210",
      "Desk call 987-654-3210",
      "PAPER_FORM_V1",
    ];
    for (const bad of invalidSources) {
      expect(consentSourceSchema.safeParse(bad).success).toBe(false);
    }

    const validMobiles = ["6000000000", "7000000000", "8123456789", "9999999999"];
    for (const okPhone of validMobiles) {
      expect(canonicalIndianMobileSchema.safeParse(okPhone).success).toBe(true);
    }
    const invalidMobiles = [
      "",
      "5999999999", // starts below 6
      "0987654321", // starts with 0
      "987654321", // 9 digits
      "98765432101", // 11 digits
      "09876543210", // leading trunk 0
      "919876543210", // country code without +
      "+919876543210", // E.164 +91
      "+91 98765 43210", // formatted
      "987-654-3210", // hyphens
      "987 654 3210", // spaces
      " 9876543210", // leading space
      "9876543210 ", // trailing space
      "(987)6543210", // parens
      "987.654.3210", // dots
      "９８７６５４３２１０", // full-width digits
      "98765abcde", // letters
    ];
    for (const badPhone of invalidMobiles) {
      expect(canonicalIndianMobileSchema.safeParse(badPhone).success).toBe(false);
    }
  });

  it("E-M16 & E-M09: handleApiError strips raw exception messages from logs and OTP purge script enforces MIGRATION_DATABASE_URL, RLS check & batching", () => {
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
    expect(purgeSrc).not.toContain("process.env.DATABASE_URL");
    expect(purgeSrc).toContain("rolbypassrls");
    expect(purgeSrc).toContain("LIMIT ${batchSize}");
  });
});
