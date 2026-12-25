import { describe, expect, it } from "vitest";
import { classifyIcuAlertLevel } from "@/services/extended-clinical-service";
import { searchClinicalCodes } from "@/lib/clinical-codes";
import { decryptFieldDraft, encryptFieldDraft } from "@/lib/offline-draft-crypto";
import { signS3ObjectRequest } from "@/lib/s3-sigv4";
import { formatPrometheusMetrics } from "@/lib/telemetry";
import { buildOpenApiSpec } from "@/lib/openapi-spec";
import { STAFF_LANG_ORDER, staffNavLabel } from "@/lib/i18n/staff";
import { hasPermission } from "@/lib/rbac";

describe("Slices 11-14 — Complete Remaining Prototype Features", () => {
  it("classifies ICU vital thresholds deterministically", () => {
    expect(classifyIcuAlertLevel({ spo2Pct: 98, gcsScore: 15, heartRateBpm: 72 })).toBe("NORMAL");
    expect(classifyIcuAlertLevel({ spo2Pct: 92, gcsScore: 15 })).toBe("ABNORMAL");
    expect(classifyIcuAlertLevel({ spo2Pct: 86 })).toBe("CRITICAL");
    expect(classifyIcuAlertLevel({ gcsScore: 7 })).toBe("CRITICAL");
  });

  it("encrypts and decrypts scoped field drafts via AES-256-GCM and rejects wrong passphrase", async () => {
    const env = await encryptFieldDraft(JSON.stringify({ note: "Synthetic intake" }), "StrongPass1!");
    expect(env.v).toBe(1);
    expect(env.cipherB64).not.toContain("Synthetic intake");
    const decrypted = await decryptFieldDraft(env, "StrongPass1!");
    expect(JSON.parse(decrypted)).toEqual({ note: "Synthetic intake" });
    await expect(decryptFieldDraft(env, "WrongPass1!")).rejects.toThrow();
  });

  it("returns starter ICD/LOINC/INN codes and preserves least-privilege RBAC", () => {
    expect(searchClinicalCodes("diagnosis", "dengue")[0]?.code).toBe("A90");
    expect(searchClinicalCodes("lab", "hemoglobin")[0]?.code).toBe("718-7");
    expect(searchClinicalCodes("drug", "metformin")[0]?.code).toBe("INN-MET-500");
    expect(hasPermission("PRIVACY_OFFICER", "dpdp:requests_manage")).toBe(true);
    expect(hasPermission("PRIVACY_OFFICER", "clinical:icu_write")).toBe(false);
    expect(hasPermission("RECEPTION", "field_drafts:write")).toBe(false);
  });

  it("signs S3 SigV4 requests deterministically and formats Prometheus + OpenAPI + 5-language nav", () => {
    const signed = signS3ObjectRequest({
      config: {
        endpoint: "https://minio.hospital.internal",
        region: "ap-south-1",
        bucket: "himss-private",
        accessKeyId: "AKIAEXAMPLE",
        secretAccessKey: "secret-example",
      },
      method: "PUT",
      objectKey: "org/fac/pat/abc.pdf",
      payloadHashHex: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      now: new Date("2026-12-25T12:00:00Z"),
    });
    expect(signed.headers.Authorization).toContain("AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261225/ap-south-1/s3/aws4_request");

    const prom = formatPrometheusMetrics({
      uptimeSeconds: 42,
      dbPingMs: 3.5,
      forcedRlsTablesConfigured: 81,
      demoExternalBlocked: true,
      pendingOutboxEvents: 1,
      deadLetterOutboxEvents: 0,
      openDpdpRequests: 2,
      pendingBreakGlassRequests: 1,
    });
    expect(prom).toContain("hospitalos_demo_external_blocked 1");
    expect(prom).toContain('hospitalos_outbox_events{status="PENDING"} 1');

    const openapi = buildOpenApiSpec();
    expect(openapi.openapi).toBe("3.1.0");
    expect(openapi.paths["/api/metrics"]).toBeDefined();

    expect(STAFF_LANG_ORDER).toEqual(["EN", "HI", "MR", "BN", "TA"]);
    expect(staffNavLabel("TA", "/pharmacy", "Pharmacy")).toBe("மருந்தகம்");
    expect(staffNavLabel("BN", "/lab", "Lab")).toBe("ল্যাবরেটরি (LIS)");
    expect(staffNavLabel("MR", "/dashboard", "Dashboard")).toBe("डॅशबोर्ड");
  });
});
