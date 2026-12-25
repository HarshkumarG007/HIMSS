import { describe, expect, it } from "vitest";
import {
  constantTimeHexEqual,
  hashShareToken,
  isValidShareTokenFormat,
  sanitizeAllowedShareScopes,
  SHARE_GRANT_UNAVAILABLE_MESSAGE,
  redeemSharedHealthRecordToken,
} from "@/services/shared-record-redeem-service";
import { generateShareAccessToken } from "@/lib/slice17-coordination";
import { isMentalHealthExcludedText } from "@/lib/ai/deidentify";

describe("Slice 17 (#51) — SharedHealthRecordGrant Redemption Guards", () => {
  it("validates strict token format and constant-time SHA-256 hex equality", () => {
    const { rawToken, accessCodeHash } = generateShareAccessToken();
    expect(isValidShareTokenFormat(rawToken)).toBe(true);
    expect(hashShareToken(rawToken)).toBe(accessCodeHash);
    expect(constantTimeHexEqual(accessCodeHash, hashShareToken(rawToken))).toBe(true);
    expect(constantTimeHexEqual(accessCodeHash, "0".repeat(64))).toBe(false);
    expect(constantTimeHexEqual("short", "short")).toBe(false);

    for (const bad of ["", "abc", "shg_short", "bad_prefix_12345678901234567890", `${rawToken}!`]) {
      expect(isValidShareTokenFormat(bad), `expected invalid: ${bad}`).toBe(false);
    }
  });

  it("strips unknown and mental-health scopes and detects indirect MHCA text", () => {
    const cleaned = sanitizeAllowedShareScopes([
      "demographics",
      "ALLERGIES",
      "MENTAL_HEALTH",
      "PSYCHOTHERAPY_NOTES",
      "MHCA_SUMMARY",
      "BILLING",
      "RAW_SQL",
      "ALLERGIES",
      42,
    ]);
    expect(cleaned).toEqual(["DEMOGRAPHICS", "ALLERGIES"]);

    expect(isMentalHealthExcludedText("Confidential psychiatric note")).toBe(true);
    expect(isMentalHealthExcludedText("Psychiatry outpatient follow-up")).toBe(true);
    expect(isMentalHealthExcludedText("Seasonal viral fever; oral hydration")).toBe(false);
  });

  it("returns uniform 404 SHARE_GRANT_UNAVAILABLE for malformed tokens without leaking PHI", async () => {
    await expect(redeemSharedHealthRecordToken("not-a-valid-token")).rejects.toMatchObject({
      statusCode: 404,
      code: "SHARE_GRANT_UNAVAILABLE",
      message: SHARE_GRANT_UNAVAILABLE_MESSAGE,
    });
  });
});
