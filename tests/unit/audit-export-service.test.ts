import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateEd25519AuditKeypair,
  verifyAuditExportBundle,
} from "@/lib/audit-export";
import type { AuthenticatedUser } from "@/lib/rbac";

const { prismaMock } = vi.hoisted(() => {
  return {
    prismaMock: {
      auditLog: {
        count: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
      },
      auditExport: {
        create: vi.fn(async () => ({ id: "aud_export_1" })),
        findFirst: vi.fn(async () => null),
      },
    },
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTransaction: vi.fn(),
  withTenantRead: vi.fn(async (_tenant: unknown, cb: (tx: typeof prismaMock) => Promise<unknown>) =>
    cb(prismaMock)
  ),
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: typeof prismaMock) => Promise<unknown>) => cb(prismaMock)
  ),
}));

import { exportAuditLogsSnapshot } from "@/services/dashboard-service";

const ADMIN: AuthenticatedUser = {
  id: "adm_1",
  name: "System Admin",
  email: "admin@hims.demo",
  role: "ADMIN",
  active: true,
  organizationId: "org_default",
  facilityId: "fac_default",
};

const SAMPLE_ROWS = [
  {
    id: "aud_2",
    seq: BigInt(1),
    actorUserId: "adm_1",
    action: "USER_CREATED",
    entityType: "User",
    entityId: "u_2",
    details: { role: "DOCTOR" },
    createdAt: new Date("2026-12-17T06:00:00.000Z"),
  },
  {
    id: "aud_1",
    seq: BigInt(2),
    actorUserId: null,
    action: "LOGIN_FAILED",
    entityType: "User",
    entityId: "anon",
    details: { attempts: 2 },
    createdAt: new Date("2026-12-17T06:00:00.000Z"),
  },
];

describe("UI-triggered audit export snapshot service (exportAuditLogsSnapshot)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("AUDIT_SIGNING_PRIVATE_KEY_PEM", "");
    vi.stubEnv("AUDIT_SIGNING_PUBLIC_KEY_PEM", "");
    vi.stubEnv("AUDIT_EXPORT_HMAC_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("defaults cleanly to unsigned SHA-256 chain mode when runtime lacks signing keys", async () => {
    prismaMock.auditLog.findMany.mockResolvedValueOnce(SAMPLE_ROWS);

    const snap = await exportAuditLogsSnapshot(ADMIN);

    expect(prismaMock.auditLog.count).not.toHaveBeenCalled();

    expect(snap.keyCustody.runtimeSigned).toBe(false);
    expect(snap.keyCustody.algorithm).toBe("unsigned");
    expect(snap.publicKeyPem).toBeNull();
    expect("records" in snap).toBe(false);
    expect(snap.totalRecords).toBe(2);
    expect(snap.truncated).toBe(false);

    const verified = verifyAuditExportBundle({
      jsonlContent: snap.jsonlContent,
      manifest: snap.manifest,
      allowUnsigned: true,
    });
    expect(verified.valid).toBe(true);
    expect(verified.verifiedRecords).toBe(2);
  });

  it("derives SPKI publicKeyPem without exposing private key when Ed25519 key is configured and flags truncation", async () => {
    const kp = generateEd25519AuditKeypair();
    vi.stubEnv("AUDIT_SIGNING_PRIVATE_KEY_PEM", kp.privateKeyPem.replace(/\n/g, "\\n"));
    vi.stubEnv("AUDIT_SIGNING_PUBLIC_KEY_PEM", "");

    prismaMock.auditLog.count.mockResolvedValueOnce(5);
    prismaMock.auditLog.findMany.mockResolvedValueOnce(SAMPLE_ROWS);

    const snap = await exportAuditLogsSnapshot(ADMIN, { limit: 1 });

    expect(prismaMock.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 2,
        orderBy: [{ seq: "asc" }],
      })
    );
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
    expect(snap.keyCustody.runtimeSigned).toBe(true);
    expect(snap.keyCustody.algorithm).toBe("ed25519");
    expect(snap.publicKeyPem).toContain("BEGIN PUBLIC KEY");
    expect(JSON.stringify(snap)).not.toContain("PRIVATE KEY");
    expect(snap.truncated).toBe(true);
    expect(snap.hasMore).toBe(true);
    expect(snap.nextCursor).toBe("1");
    expect(snap.totalRecords).toBe(5);

    const verified = verifyAuditExportBundle({
      jsonlContent: snap.jsonlContent,
      manifest: snap.manifest,
      publicKeyPem: snap.publicKeyPem!,
    });
    expect(verified.valid).toBe(true);
    expect(verified.verifiedRecords).toBe(1);
  });

  it("supports HMAC-SHA256 mode without leaking the HMAC secret in the response", async () => {
    const hmacSecret = "super-secret-hmac-signing-key-2026";
    vi.stubEnv("AUDIT_EXPORT_HMAC_KEY", hmacSecret);

    prismaMock.auditLog.findMany.mockResolvedValueOnce(SAMPLE_ROWS);

    const snap = await exportAuditLogsSnapshot(ADMIN);

    expect(prismaMock.auditLog.count).not.toHaveBeenCalled();

    expect(snap.keyCustody.runtimeSigned).toBe(true);
    expect(snap.keyCustody.algorithm).toBe("hmac-sha256");
    expect(snap.publicKeyPem).toBeNull();
    expect(JSON.stringify(snap)).not.toContain(hmacSecret);

    const verified = verifyAuditExportBundle({
      jsonlContent: snap.jsonlContent,
      manifest: snap.manifest,
      hmacSecret,
    });
    expect(verified.valid).toBe(true);
    expect(verified.verifiedRecords).toBe(2);
  });

  it("fails closed when AuditExport checkpoint persistence fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    prismaMock.auditLog.findMany.mockResolvedValueOnce(SAMPLE_ROWS);
    prismaMock.auditExport.create.mockRejectedValueOnce(new Error("DB write denied"));

    try {
      await expect(exportAuditLogsSnapshot(ADMIN)).rejects.toThrow("DB write denied");
      expect(consoleSpy).toHaveBeenCalledWith(
        "[DB_SECURITY_ALERT]",
        expect.stringContaining("AUDIT_EXPORT_CHECKPOINT_FAILED")
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
