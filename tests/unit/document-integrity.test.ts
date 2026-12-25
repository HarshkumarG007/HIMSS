import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CONTENT_SHA256_HEADER,
  DOCUMENT_INTEGRITY_ALGO_HEADER,
  DOCUMENT_LEGAL_NOTICE_HEADER,
  DOCUMENT_SHA256_HEADER,
  FHIR_LEGAL_NOTICE_VALUE,
  buildBinaryIntegrityHeaders,
  computeContentSha256Hex,
  jsonOkWithIntegrity,
} from "@/lib/document-integrity";
import { PROTOTYPE_MODE_HEADER } from "@/lib/reality/demo-enforcement";

describe("Document & export integrity headers", () => {
  it("computes deterministic lowercase hex SHA-256 for strings and binary payloads", () => {
    expect(computeContentSha256Hex("hello")).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    );
    expect(computeContentSha256Hex(new Uint8Array([0, 1, 2, 255]))).toBe(
      crypto.createHash("sha256").update(Buffer.from([0, 1, 2, 255])).digest("hex")
    );
  });

  it("emits X-Content-SHA256 matching exact HTTP wire bytes without mutating payload", async () => {
    const payload = { bundle: { resourceType: "Bundle", note: "नमस्ते" }, signature: "abc123" };
    const res = jsonOkWithIntegrity(payload, {
      legalNotice: FHIR_LEGAL_NOTICE_VALUE,
      documentSha256: "deadbeef".repeat(8),
    });
    const raw = await res.text();
    const expectedHash = crypto.createHash("sha256").update(raw, "utf8").digest("hex");

    expect(res.status).toBe(200);
    expect(res.headers.get(CONTENT_SHA256_HEADER)).toBe(expectedHash);
    expect(res.headers.get(DOCUMENT_SHA256_HEADER)).toBe("deadbeef".repeat(8));
    expect(res.headers.get(DOCUMENT_INTEGRITY_ALGO_HEADER)).toBe("SHA-256");
    expect(res.headers.get(DOCUMENT_LEGAL_NOTICE_HEADER)).toBe(FHIR_LEGAL_NOTICE_VALUE);
    expect(res.headers.get(PROTOTYPE_MODE_HEADER)).toContain("REALITY-FIRST-DEMO");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(JSON.parse(raw)).toEqual({ data: payload });
  });

  it("builds binary download headers with both stored and computed SHA-256 hashes", () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const stored = "a".repeat(64);
    const headers = buildBinaryIntegrityHeaders({
      bytes,
      mimeType: "application/pdf",
      fileName: "report.pdf",
      storedSha256Hex: stored,
    });

    expect(headers["Content-Type"]).toBe("application/pdf");
    expect(headers["Content-Disposition"]).toBe('attachment; filename="report.pdf"');
    expect(headers["Content-Length"]).toBe("4");
    expect(headers[DOCUMENT_SHA256_HEADER]).toBe(stored);
    expect(headers[CONTENT_SHA256_HEADER]).toBe(computeContentSha256Hex(bytes));
    expect(headers[DOCUMENT_INTEGRITY_ALGO_HEADER]).toBe("SHA-256");
    expect(headers["Cache-Control"]).toContain("no-store");
    for (const [k, v] of Object.entries(headers)) {
      expect(v, `header ${k} must be strict printable ASCII`).toMatch(/^[\x20-\x7E]+$/);
    }
  });
});
