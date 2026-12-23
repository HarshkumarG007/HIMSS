import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  computeOtpCodeHash,
  generateNumericOtpCode,
  hashPhoneHmac,
  maskPhoneNumber,
} from "@/lib/otp-crypto";
import {
  DevOnlyStubVerificationProvider,
  getVerificationProvider,
  TraiDltOtpVerificationProvider,
} from "@/lib/verification-provider";
import {
  TraiDltSmsAdapter,
  WhatsAppBusinessAdapter,
} from "@/lib/notification-provider";
import { proxy } from "@/proxy";

describe("Phase 17.3-D — OTP Crypto, Hard-Disabled Prod Demo Stub, Origin Allowlist & Provider Adapters", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("generates CSPRNG 6-digit codes and binds HMAC digests to challengeId, phone, purpose, and userId", () => {
    const code = generateNumericOtpCode();
    expect(code).toMatch(/^\d{6}$/);
    const phoneHash = hashPhoneHmac("9876543210");
    expect(phoneHash).toMatch(/^[0-9a-f]{64}$/);
    expect(maskPhoneNumber("+91-9876543210")).toBe("***3210");

    const base = computeOtpCodeHash({
      challengeId: "otp_1",
      phoneHash,
      purpose: "GUEST_BOOKING",
      subjectUserId: null,
      code: "123456",
    });
    expect(
      computeOtpCodeHash({
        challengeId: "otp_2",
        phoneHash,
        purpose: "GUEST_BOOKING",
        subjectUserId: null,
        code: "123456",
      })
    ).not.toBe(base);
    expect(
      computeOtpCodeHash({
        challengeId: "otp_1",
        phoneHash,
        purpose: "STAFF_MFA",
        subjectUserId: null,
        code: "123456",
      })
    ).not.toBe(base);
    expect(
      computeOtpCodeHash({
        challengeId: "otp_1",
        phoneHash,
        purpose: "GUEST_BOOKING",
        subjectUserId: "user_1",
        code: "123456",
      })
    ).not.toBe(base);
  });

  it("permanently blocks demo OTP stub in NODE_ENV=production even when ENABLE_DEMO_VERIFICATION=true", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENABLE_DEMO_VERIFICATION", "true");
    vi.stubEnv("SMS_DLT_API_URL", "");
    vi.stubEnv("OTP_PROVIDER", "");

    expect(() => getVerificationProvider()).toThrow(/permanently disabled|not configured/i);
    const devStub = new DevOnlyStubVerificationProvider();
    await expect(
      devStub.deliverOtp({
        challengeId: "otp_x",
        phone: "9876543210",
        code: "482910",
        purpose: "GUEST_BOOKING",
        expiresAt: new Date(Date.now() + 300_000),
        facilityCode: "MAIN",
        idempotencyKey: "k1",
      })
    ).rejects.toMatchObject({ statusCode: 503, code: "OTP_PROVIDER_NOT_CONFIGURED" });
  });

  it("propagates Idempotency-Key and DLT/WhatsApp payloads and reconciles delivery status", async () => {
    vi.stubEnv("SMS_DLT_API_URL", "https://sms.example.test/v1/send");
    vi.stubEnv("SMS_DLT_STATUS_URL", "https://sms.example.test/v1/status");
    vi.stubEnv("SMS_DLT_API_KEY", "test-key-sms");
    vi.stubEnv("SMS_DLT_ENTITY_ID", "1101234567890");
    vi.stubEnv("SMS_DLT_SENDER_ID", "HIMSSP");
    vi.stubEnv("SMS_DLT_OTP_TEMPLATE_ID", "120716000001");
    vi.stubEnv("SMS_DLT_TEMPLATE_MAP_JSON", JSON.stringify({ WAITLIST_OFFER: "120716000002" }));

    vi.stubEnv("WHATSAPP_API_URL", "https://graph.example.test/v20.0");
    vi.stubEnv("WHATSAPP_STATUS_URL", "https://wa-status.example.test/status");
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "test-wa-token");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "100200300");
    vi.stubEnv("WHATSAPP_TEMPLATE_MAP_JSON", JSON.stringify({ BOOKING_CONFIRMED: "opd_booking_v1" }));

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const s = String(url);
      if (s.includes("sms.example.test/v1/send")) {
        const hdrs = init?.headers as Record<string, string>;
        expect(hdrs["Idempotency-Key"]).toBeTruthy();
        const body = JSON.parse(String(init?.body));
        expect(body.entityId).toBe("1101234567890");
        expect(body.senderId).toBe("HIMSSP");
        return new Response(JSON.stringify({ messageId: "sms_ext_1" }), { status: 200 });
      }
      if (s.includes("sms.example.test/v1/status")) {
        return new Response(JSON.stringify({ status: "DELIVERED" }), { status: 200 });
      }
      if (s.includes("graph.example.test/v20.0/100200300/messages")) {
        const hdrs = init?.headers as Record<string, string>;
        // Meta Cloud API omits non-standard Idempotency-Key (E-H10)
        expect(hdrs["Idempotency-Key"]).toBeUndefined();
        return new Response(JSON.stringify({ messages: [{ id: "wamid.123" }] }), { status: 200 });
      }
      if (s.includes("wa-status.example.test/status")) {
        return new Response(JSON.stringify({ status: "FAILED", error: "USER_OPTED_OUT" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const otpProv = new TraiDltOtpVerificationProvider();
    const otpRes = await otpProv.deliverOtp({
      challengeId: "otp_abc",
      phone: "9876543210",
      code: "739204",
      purpose: "GUEST_BOOKING",
      expiresAt: new Date(Date.now() + 300_000),
      facilityCode: "MAIN",
      idempotencyKey: "otp-idem-1",
    });
    expect(otpRes).toMatchObject({ dispatched: true, externalMessageId: "sms_ext_1", dltTemplateId: "120716000001" });

    const smsAdapter = new TraiDltSmsAdapter();
    const smsRes = await smsAdapter.enqueue({
      channel: "SMS",
      recipientMasked: "***3210",
      recipientPhone: "9876543210",
      template: "WAITLIST_OFFER",
      tokenDisplay: "GEN-012",
      facilityCode: "MAIN",
      idempotencyKey: "sms-idem-1",
    });
    expect(smsRes).toMatchObject({ queued: true, externalMessageId: "sms_ext_1", dltTemplateId: "120716000002" });
    expect(await smsAdapter.reconcileStatus("sms_ext_1")).toEqual({ status: "DELIVERED" });

    const waAdapter = new WhatsAppBusinessAdapter();
    const waRes = await waAdapter.enqueue({
      channel: "WHATSAPP",
      recipientMasked: "***3210",
      recipientPhone: "919876543210",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-012",
      facilityCode: "MAIN",
      idempotencyKey: "wa-idem-1",
    });
    expect(waRes).toMatchObject({ queued: true, externalMessageId: "wamid.123", dltTemplateId: "opd_booking_v1" });
    expect(await waAdapter.reconcileStatus("wamid.123")).toEqual({ status: "FAILED", lastError: "USER_OPTED_OUT" });
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it("fails closed when SMS_DLT / WhatsApp credentials are absent and enforces APP_ORIGIN in proxy", async () => {
    vi.stubEnv("SMS_DLT_API_URL", "");
    vi.stubEnv("WHATSAPP_API_URL", "");
    const smsFail = await new TraiDltSmsAdapter().enqueue({
      channel: "SMS",
      recipientMasked: "***1111",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "A-1",
      facilityCode: "MAIN",
    });
    expect(smsFail.queued).toBe(false);
    expect(smsFail.providerStatus).toBe("REJECTED");

    const waFail = await new WhatsAppBusinessAdapter().enqueue({
      channel: "WHATSAPP",
      recipientMasked: "***1111",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "A-1",
      facilityCode: "MAIN",
    });
    expect(waFail.queued).toBe(false);
    expect(waFail.providerStatus).toBe("REJECTED");

    vi.stubEnv("APP_ORIGIN", "https://portal.hospital.in,https://kiosk.hospital.in:8443");
    vi.stubEnv("REQUIRE_ORIGIN_HEADER", "true");

    const missingOrigin = new NextRequest("https://portal.hospital.in/api/auth/login", { method: "POST" });
    expect((await proxy(missingOrigin)).status).toBe(403);

    const badPort = new NextRequest("https://portal.hospital.in/api/auth/login", {
      method: "POST",
      headers: { origin: "https://kiosk.hospital.in:9999" },
    });
    expect((await proxy(badPort)).status).toBe(403);

    const okOrigin = new NextRequest("https://portal.hospital.in/api/auth/login", {
      method: "POST",
      headers: { origin: "https://kiosk.hospital.in:8443" },
    });
    expect((await proxy(okOrigin)).status).toBe(200);
  });
});
