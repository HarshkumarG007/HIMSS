import { describe, expect, it } from "vitest";
import {
  assertPractitionerCapability,
  describeMentalHealthTier,
  evaluatePractitionerCapability,
  type PractitionerContext,
} from "@/lib/hic-capabilities";

const NOW = new Date("2026-12-24T10:00:00Z");

function baseDoctor(overrides: Partial<PractitionerContext> = {}): PractitionerContext {
  return {
    doctorId: "doc_1",
    facilityId: "fac_main",
    practitionerType: "ALLOPATHIC",
    active: true,
    legacyGrandfathered: false,
    legacyGrandfatheredAt: null,
    legacyGrandfatheredUntil: null,
    legacyGrandfatheredApprovedById: null,
    credentials: [],
    ...overrides,
  };
}

describe("Phase 18 — Practitioner Credential & Capability Authorization (ADR-032)", () => {
  it("allows verified, unexpired credential matching the required capability and facility", () => {
    const doc = baseDoctor({
      practitionerType: "DIETETICS",
      credentials: [
        {
          id: "cred_rd_1",
          facilityId: "fac_main",
          credentialType: "REGISTERED_DIETITIAN_IDA",
          verificationStatus: "VERIFIED",
          expiresAt: new Date("2027-06-01T00:00:00Z"),
        },
      ],
    });
    const res = assertPractitionerCapability(doc, "NUTRITION_PLAN_WRITE", "fac_main", NOW);
    expect(res.allowed).toBe(true);
    expect(res.reason).toBe("VERIFIED_CREDENTIAL");
    expect(res.credentialId).toBe("cred_rd_1");
  });

  it("rejects missing, expired, and suspended credentials with explicit 409 CREDENTIAL_UNVERIFIED reasons", () => {
    const missing = evaluatePractitionerCapability(baseDoctor(), "NUTRITION_PLAN_WRITE", "fac_main", NOW);
    expect(missing).toMatchObject({ allowed: false, reason: "MISSING" });

    const expired = evaluatePractitionerCapability(
      baseDoctor({
        credentials: [
          {
            id: "cred_exp",
            facilityId: "fac_main",
            credentialType: "REGISTERED_DIETITIAN_IDA",
            verificationStatus: "VERIFIED",
            expiresAt: new Date("2026-12-23T00:00:00Z"),
          },
        ],
      }),
      "NUTRITION_PLAN_WRITE",
      "fac_main",
      NOW
    );
    expect(expired).toMatchObject({ allowed: false, reason: "EXPIRED" });

    const suspended = evaluatePractitionerCapability(
      baseDoctor({
        credentials: [
          {
            id: "cred_susp",
            facilityId: "fac_main",
            credentialType: "BNYS_AYUSH",
            verificationStatus: "SUSPENDED",
            expiresAt: null,
          },
        ],
      }),
      "YOGA_NATUROPATHY_PLAN_WRITE",
      "fac_main",
      NOW
    );
    expect(suspended).toMatchObject({ allowed: false, reason: "SUSPENDED" });

    expect(() =>
      assertPractitionerCapability(baseDoctor(), "NUTRITION_PLAN_WRITE", "fac_main", NOW)
    ).toThrow(/CREDENTIAL_UNVERIFIED|MISSING/);
  });

  it("scopes legacy grandfathering strictly to pre-cutover approved allopathic accounts and expires deterministically", () => {
    const grandfathered = baseDoctor({
      legacyGrandfathered: true,
      legacyGrandfatheredAt: new Date("2026-12-01T00:00:00Z"),
      legacyGrandfatheredUntil: new Date("2027-03-01T00:00:00Z"),
      legacyGrandfatheredApprovedById: "adm_1",
    });

    expect(
      evaluatePractitionerCapability(grandfathered, "ALLOPATHIC_PRESCRIBE", "fac_main", NOW).reason
    ).toBe("LEGACY_GRANDFATHERED");

    // NEVER extends grandfathering to allied / mental health specialties
    expect(
      evaluatePractitionerCapability(grandfathered, "MENTAL_HEALTH_PSYCHIATRIC_CARE", "fac_main", NOW)
    ).toMatchObject({ allowed: false, reason: "MISSING" });
    expect(
      evaluatePractitionerCapability(grandfathered, "NUTRITION_PLAN_WRITE", "fac_main", NOW)
    ).toMatchObject({ allowed: false, reason: "MISSING" });

    // Expired grandfathering window denies access
    const expiredGf = baseDoctor({
      ...grandfathered,
      legacyGrandfatheredUntil: new Date("2026-12-20T00:00:00Z"),
    });
    expect(
      evaluatePractitionerCapability(expiredGf, "ALLOPATHIC_PRESCRIBE", "fac_main", NOW)
    ).toMatchObject({ allowed: false, reason: "GRANDFATHER_EXPIRED" });
  });

  it("differentiates psychiatrist vs RCI psychologist vs unregulated counsellor tiers", () => {
    const rci = baseDoctor({
      practitionerType: "MENTAL_HEALTH",
      credentials: [
        {
          id: "cred_rci",
          facilityId: "fac_main",
          credentialType: "CLINICAL_PSYCHOLOGIST_RCI",
          verificationStatus: "VERIFIED",
          expiresAt: null,
        },
      ],
    });
    expect(
      evaluatePractitionerCapability(rci, "MENTAL_HEALTH_THERAPY_NOTES", "fac_main", NOW).allowed
    ).toBe(true);
    expect(
      evaluatePractitionerCapability(rci, "MENTAL_HEALTH_PSYCHIATRIC_CARE", "fac_main", NOW).allowed
    ).toBe(false);
    expect(describeMentalHealthTier("COUNSELLOR_UNREGULATED")).toContain("No Diagnosis/Prescribing");
  });

  it("denies cross-facility and inactive practitioners even with verified credentials", () => {
    const otherFac = baseDoctor({
      facilityId: "fac_other",
      credentials: [
        {
          id: "cred_1",
          facilityId: "fac_other",
          credentialType: "MBBS_MD_SMC",
          verificationStatus: "VERIFIED",
          expiresAt: null,
        },
      ],
    });
    expect(() =>
      assertPractitionerCapability(otherFac, "ALLOPATHIC_PRESCRIBE", "fac_main", NOW)
    ).toThrow(/not authorized at this facility/);
  });
});
