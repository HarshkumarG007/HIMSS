import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildOpaqueStorageKey,
  computeBufferSha256,
  readPrivateDocumentBytes,
  sanitizeDocumentFileName,
  verifyAllowedMimeAndMagicBytes,
  writePrivateDocumentBytes,
} from "@/lib/document-storage";
import {
  createActiveMedicationSchema,
  createConditionSchema,
  registerPatientDocumentSchema,
  updateActiveMedicationSchema,
} from "@/validators/ehr-documents";
import { hasPermission } from "@/lib/rbac";

const { mockDocFindFirst, mockDocCreate, mockAuditCreate, mockPatientFindFirst } = vi.hoisted(() => ({
  mockDocFindFirst: vi.fn(),
  mockDocCreate: vi.fn(),
  mockAuditCreate: vi.fn().mockResolvedValue({ id: "aud_1" }),
  mockPatientFindFirst: vi.fn().mockResolvedValue({ id: "pat_1", mergedIntoPatientId: null }),
}));

vi.mock("@/lib/db-locks", () => ({
  lockPatientForShare: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/prisma", () => ({
  withTenantRead: vi.fn(async (_t: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn({ patientDocument: { findMany: vi.fn().mockResolvedValue([]) } })
  ),
  withTenantTransaction: vi.fn(async (_t: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      patient: { findFirst: mockPatientFindFirst },
      patientDocument: { findFirst: mockDocFindFirst, create: mockDocCreate },
      auditLog: { create: mockAuditCreate },
    })
  ),
}));

import { registerPatientDocument } from "@/services/ehr-document-service";

describe("Slice 4 — Structured EHR Core & Versioned Private Document Registry", () => {
  let tmpDir = "";

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.HIMSS_DOCUMENT_STORAGE_DRIVER;
    delete process.env.HIMSS_DOCUMENT_STORAGE_DIR;
  });

  afterAll(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("sanitizes filenames, enforces magic bytes, and blocks MIME spoofing", () => {
    expect(sanitizeDocumentFileName("../../etc/passwd.pdf")).toBe("passwd.pdf");
    expect(sanitizeDocumentFileName("lab report (final).pdf")).toBe("lab_report__final_.pdf");

    const fakePdf = Buffer.from("NOT A PDF", "utf8");
    expect(() => verifyAllowedMimeAndMagicBytes("application/pdf", fakePdf)).toThrow();

    const realPdf = Buffer.from("%PDF-1.7\nhello", "ascii");
    expect(verifyAllowedMimeAndMagicBytes("application/pdf", realPdf)).toBe("application/pdf");

    const realPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(verifyAllowedMimeAndMagicBytes("image/png", realPng)).toBe("image/png");

    const realJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    expect(verifyAllowedMimeAndMagicBytes("image/jpeg", realJpg)).toBe("image/jpeg");

    expect(() => verifyAllowedMimeAndMagicBytes("text/html", Buffer.from("<script>"))).toThrow();
  });

  it("writes & reads LOCAL_PRIVATE bytes with SHA-256 verification and rejects tampering & path escapes", async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "himss-s4-docs-"));
    process.env.HIMSS_DOCUMENT_STORAGE_DRIVER = "LOCAL_PRIVATE";
    process.env.HIMSS_DOCUMENT_STORAGE_DIR = tmpDir;

    const key = buildOpaqueStorageKey("org_1", "fac_1", "pat_1", "application/pdf");
    const content = Buffer.from("%PDF-1.7\nlab-report-synthetic", "ascii");
    const sha = computeBufferSha256(content);

    await writePrivateDocumentBytes("LOCAL_PRIVATE", key, content);
    const readBack = await readPrivateDocumentBytes("LOCAL_PRIVATE", key, sha);
    expect(readBack.equals(content)).toBe(true);

    // Tampered checksum MUST fail closed
    await expect(
      readPrivateDocumentBytes("LOCAL_PRIVATE", key, "0".repeat(64))
    ).rejects.toMatchObject({ statusCode: 500, code: "DOCUMENT_CHECKSUM_MISMATCH" });

    // Path traversal key MUST be rejected
    await expect(
      readPrivateDocumentBytes("LOCAL_PRIVATE", "../secret.pdf", sha)
    ).rejects.toMatchObject({ statusCode: 400 });

    // METADATA_ONLY and S3_PRIVATE fail closed
    await expect(
      readPrivateDocumentBytes("METADATA_ONLY", key, sha)
    ).rejects.toMatchObject({ statusCode: 503 });
    await expect(
      readPrivateDocumentBytes("S3_PRIVATE", key, sha)
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it("validates structured condition code pairs, medication stop reasons, and excludes mental-health category", () => {
    expect(() =>
      createConditionSchema.parse({ codeSystem: "ICD_11", displayName: "Diabetes" })
    ).toThrow();
    expect(
      createConditionSchema.parse({ codeSystem: "ICD_11", code: "5A11", displayName: "Type 2 Diabetes" }).code
    ).toBe("5A11");

    expect(() =>
      updateActiveMedicationSchema.parse({ status: "STOPPED", stopReason: "no" })
    ).toThrow();
    expect(
      createActiveMedicationSchema.parse({ medicationName: "Metformin", dosage: "500mg", frequency: "BD" }).source
    ).toBe("PRESCRIBED");

    // Mental health records MUST stay isolated in MentalHealthNote, never PatientDocument
    expect(() =>
      registerPatientDocumentSchema.parse({
        category: "MENTAL_HEALTH_RECORD",
        title: "Therapy note",
        fileName: "note.pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256Hex: "a".repeat(64),
      })
    ).toThrow();
  });

  it("increments document version when superseding and blocks RECEPTION from private clinical docs", async () => {
    expect(hasPermission("RECEPTION", "documents:read")).toBe(false);
    expect(hasPermission("RECEPTION", "documents:write")).toBe(false);
    expect(hasPermission("RECEPTION", "ehr:conditions_write")).toBe(false);

    mockDocFindFirst.mockResolvedValue({ id: "doc_v1", version: 2 });
    mockDocCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...data,
      id: "doc_v3",
      createdAt: new Date(),
      uploadedBy: { id: "u_adm", name: "Admin", role: "ADMIN" },
    }));

    const out = await registerPatientDocument(
      "pat_1",
      {
        category: "LAB_REPORT",
        title: "CBC Report",
        fileName: "cbc-v3.pdf",
        mimeType: "application/pdf",
        sizeBytes: 256,
        sha256Hex: "b".repeat(64),
        supersedesDocumentId: "doc_v1",
      },
      {
        id: "u_adm",
        name: "Admin",
        email: "adm@example.invalid",
        role: "ADMIN",
        active: true,
        organizationId: "org_1",
        facilityId: "fac_1",
      }
    );

    expect(out.version).toBe(3);
    expect(out.storageDriver).toBe("METADATA_ONLY");
    expect(mockAuditCreate).toHaveBeenCalledTimes(1);
    expect(mockAuditCreate.mock.calls[0][0].data.action).toBe("DOCUMENT_REGISTERED");
  });

  it("blocks writes against merged source patient profiles (409 PATIENT_MERGED)", async () => {
    mockPatientFindFirst.mockResolvedValueOnce({ id: "pat_src", mergedIntoPatientId: "pat_tgt" });
    await expect(
      registerPatientDocument(
        "pat_src",
        {
          category: "OTHER",
          title: "Scan",
          fileName: "scan.pdf",
          mimeType: "application/pdf",
          sizeBytes: 128,
          sha256Hex: "c".repeat(64),
        },
        {
          id: "u_adm",
          name: "Admin",
          email: "adm@example.invalid",
          role: "ADMIN",
          active: true,
          organizationId: "org_1",
          facilityId: "fac_1",
        }
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "PATIENT_MERGED" });
  });
});
