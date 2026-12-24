import { describe, expect, it } from "vitest";
import { createTeleconsultSchema } from "@/validators/telemedicine";
import { STAFF_NAV_LABELS, staffNavLabel } from "@/lib/i18n/staff";

describe("Slice 9 — Telemedicine HTTPS Validation & Staff EN/HI i18n", () => {
  it("accepts bare HTTPS meeting URLs and rejects http://, javascript:, or embedded credentials", () => {
    expect(
      createTeleconsultSchema.parse({
        patientId: "p1",
        doctorId: "d1",
        meetingUrl: "https://meet.jit.si/himss-room-101",
      }).meetingUrl
    ).toBe("https://meet.jit.si/himss-room-101");

    for (const bad of ["http://meet.jit.si/x", "javascript:alert(1)", "https://u:p@meet.jit.si/x"]) {
      expect(() =>
        createTeleconsultSchema.parse({ patientId: "p1", doctorId: "d1", meetingUrl: bad })
      ).toThrow();
    }
  });

  it("maintains exact EN/HI key parity across every staff navigation route", () => {
    expect(Object.keys(STAFF_NAV_LABELS.HI).sort()).toEqual(
      Object.keys(STAFF_NAV_LABELS.EN).sort()
    );
    expect(staffNavLabel("HI", "/pharmacy", "Pharmacy")).toBe("फार्मेसी");
    expect(staffNavLabel("EN", "/lab", "Laboratory (LIS)")).toBe("Laboratory (LIS)");
  });
});
