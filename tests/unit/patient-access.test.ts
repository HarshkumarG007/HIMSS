import { describe, expect, it } from "vitest";
import { buildQrSvgPath, encodeQrMatrix } from "@/lib/qr-svg";
import { PATIENT_ACCESS_DICT, getPatientStrings } from "@/lib/i18n/patient-access";
import { DemoNoOpNotificationProvider } from "@/lib/notification-provider";
import { remoteGuestBookSchema } from "@/validators/patient-access";

describe("Slice D — Local QR SVG, Bilingual i18n, Notification Stub & Validators", () => {
  it("encodes valid ISO 18004 QR matrices with exact finder & timing patterns and SVG paths (no external API)", () => {
    const url = "https://himss-portal.vercel.app/queue/AbCdEfGhIjKlMnOpQrStUvWxYz123456";
    const qr = encodeQrMatrix(url);
    expect(qr.version).toBeGreaterThanOrEqual(4);
    expect(qr.version).toBeLessThanOrEqual(6);
    expect(qr.size).toBe(17 + qr.version * 4);

    // Top-left finder corners must be dark
    expect(qr.modules[0][0]).toBe(true);
    expect(qr.modules[0][6]).toBe(true);
    expect(qr.modules[6][0]).toBe(true);
    expect(qr.modules[3][3]).toBe(true);
    expect(qr.modules[1][1]).toBe(false);

    // Timing pattern alternates dark/light along row 6
    expect(qr.modules[6][8]).toBe(true);
    expect(qr.modules[6][9]).toBe(false);
    expect(qr.modules[6][10]).toBe(true);

    // Dark module at (size - 8, 8)
    expect(qr.modules[qr.size - 8][8]).toBe(true);

    const svg = buildQrSvgPath(url, 2);
    expect(svg.viewBoxSize).toBe(qr.size + 4);
    expect(svg.path.startsWith("M")).toBe(true);
  });

  it("maintains 100% translation key parity between English and Hindi dictionaries", () => {
    const enKeys = Object.keys(PATIENT_ACCESS_DICT.en).sort();
    const hiKeys = Object.keys(PATIENT_ACCESS_DICT.hi).sort();
    expect(hiKeys).toEqual(enKeys);
    for (const k of enKeys) {
      expect(getPatientStrings("hi")[k as keyof typeof PATIENT_ACCESS_DICT.hi].trim().length).toBeGreaterThan(0);
    }
  });

  it("validates guest booking payload strictly and keeps notification stub decoupled", async () => {
    const parsed = remoteGuestBookSchema.parse({
      facilityCode: "MAIN",
      slotId: "slot_1",
      fullName: "Riya Verma",
      phone: "+91-9876543210",
      ageYears: 28,
      gender: "FEMALE",
      visitType: "NEW",
      reason: "Fever checkup",
      challengeId: "otp_testchallenge01",
      verificationCode: "482910",
      smsConsent: true,
    });
    expect(parsed.facilityCode).toBe("MAIN");
    expect(parsed.challengeId).toBe("otp_testchallenge01");
    expect(() =>
      remoteGuestBookSchema.parse({
        facilityCode: "MAIN",
        slotId: "slot_1",
        fullName: "Riya Verma",
        phone: "12",
        ageYears: 28,
        gender: "FEMALE",
        challengeId: "otp_testchallenge01",
        verificationCode: "482910",
      })
    ).toThrow();

    const notifier = new DemoNoOpNotificationProvider();
    expect(notifier.isDemoStub).toBe(true);
    const res = await notifier.enqueue({
      channel: "SMS",
      recipientMasked: "***3210",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-001",
      facilityCode: "MAIN",
    });
    expect(res.queued).toBe(false);
    expect(res.isDemoStub).toBe(true);
  });
});
