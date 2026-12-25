import { describe, expect, it } from "vitest";
import {
  assertNoMentalHealthScope,
  generateShareAccessToken,
  hashDonorPhone,
} from "@/lib/slice17-coordination";
import { STAFF_LANG_ORDER, STAFF_NAV_LABELS } from "@/lib/i18n/staff";
import { hasPermission } from "@/lib/rbac";
import { createRecordShareGrantSchema } from "@/validators/slice17-ecosystem";

describe("Slice 17 (#50) — Rural/CHW Referrals, Incidents, Record Sharing, Donors & THOTA Logs", () => {
  it("generates hashed-only share tokens and strictly blocks mental-health scopes", () => {
    const t1 = generateShareAccessToken();
    const t2 = generateShareAccessToken();
    expect(t1.rawToken.startsWith("shg_")).toBe(true);
    expect(t1.accessCodeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(t1.accessCodeHash).not.toBe(t2.accessCodeHash);

    expect(() => assertNoMentalHealthScope(["LAB_REPORTS", "MENTAL_HEALTH"])).toThrow(/MHCA 2017/i);
    expect(
      createRecordShareGrantSchema.safeParse({
        patientId: "pat_1",
        recipientLabel: "Spouse",
        recipientKind: "CAREGIVER",
        allowedScopes: ["LAB_REPORTS"],
        mentalHealthExcluded: false,
        expiresInHours: 24,
      }).success
    ).toBe(false);
  });

  it("HMAC-hashes donor phones without storing plaintext", () => {
    const h = hashDonorPhone("+91 98765 43210");
    expect(h).toMatch(/^[a-f0-9]{64}$/);
    expect(h).not.toContain("98765");
  });

  it("enforces 33-item 5-language nav parity and strict PRIVACY_OFFICER isolation", () => {
    const enKeys = Object.keys(STAFF_NAV_LABELS.EN).sort();
    expect(enKeys.length).toBe(33);
    for (const lang of STAFF_LANG_ORDER) {
      expect(Object.keys(STAFF_NAV_LABELS[lang]).sort()).toEqual(enKeys);
    }

    expect(hasPermission("PRIVACY_OFFICER", "rural:referrals_manage")).toBe(false);
    expect(hasPermission("PRIVACY_OFFICER", "incidents:report")).toBe(false);
    expect(hasPermission("PRIVACY_OFFICER", "incidents:read")).toBe(false);
    expect(hasPermission("PRIVACY_OFFICER", "sharing:manage")).toBe(false);
    expect(hasPermission("PRIVACY_OFFICER", "coordination:registry_manage")).toBe(false);
    expect(hasPermission("PHARMACIST", "incidents:report")).toBe(true);
    expect(hasPermission("LAB_TECH", "incidents:report")).toBe(true);
    expect(hasPermission("DOCTOR", "sharing:manage")).toBe(true);
  });
});
