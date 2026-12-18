import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "@/lib/rbac";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    auditLog: {
      count: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    auditExport: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTransaction: vi.fn(),
}));

import { exportAuditLogsSnapshot, listAuditLogs } from "@/services/dashboard-service";

const adminActor: AuthenticatedUser = {
  id: "admin_decouple_1",
  name: "Audit Admin",
  email: "admin@hims.demo",
  role: "ADMIN",
  active: true,
};

describe("Batch 1 B1.1 — Audit Export Decoupling, Failure Safety & BigInt Serialization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes 0 COMPLETE AuditExport rows and never touches AuditLog when bundle serialization throws", async () => {
    prismaMock.auditLog.count.mockResolvedValueOnce(1);
    prismaMock.auditLog.findMany.mockResolvedValueOnce([
      {
        id: "aud_bad_ts",
        seq: BigInt(42),
        actorUserId: "admin_decouple_1",
        action: "BROKEN_ROW",
        entityType: "Bill",
        entityId: "bill_bad",
        details: {},
        // Invalid timestamp forces buildAuditExportBundle serialization failure before metadata persist
        createdAt: new Date("invalid-date"),
      },
    ]);

    await expect(exportAuditLogsSnapshot(adminActor)).rejects.toThrow(
      /Invalid audit record timestamp/
    );

    expect(prismaMock.auditExport.create).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it("rejects non-numeric cursors with 400 BAD_REQUEST before querying PostgreSQL", async () => {
    await expect(
      exportAuditLogsSnapshot(adminActor, { cursor: "abc-not-bigint" })
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "BAD_REQUEST",
    });

    await expect(
      exportAuditLogsSnapshot(adminActor, { cursor: "-5" })
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "BAD_REQUEST",
    });

    expect(prismaMock.auditLog.findMany).not.toHaveBeenCalled();
  });

  it("defaults limit to 2000, caps max at 5000, returns BigInt-safe JSON with cursor stitching", async () => {
    // 1. Default take = 2000 + 1
    prismaMock.auditLog.count.mockResolvedValueOnce(0);
    prismaMock.auditLog.findMany.mockResolvedValueOnce([]);
    const emptySnap = await exportAuditLogsSnapshot(adminActor);
    expect(prismaMock.auditLog.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 2001 })
    );
    expect(() => JSON.stringify(emptySnap)).not.toThrow();
    expect(emptySnap.nextCursor).toBeNull();
    expect(emptySnap.hasMore).toBe(false);

    // 2. Excess limit clamps to 5000 (+1 probe)
    prismaMock.auditLog.count.mockResolvedValueOnce(0);
    prismaMock.auditLog.findMany.mockResolvedValueOnce([]);
    await exportAuditLogsSnapshot(adminActor, { limit: 99_999 });
    expect(prismaMock.auditLog.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 5001 })
    );

    // 3. Cursor chaining uses completed AuditExport checkpoint hash & startSeq cleanly
    prismaMock.auditLog.count.mockResolvedValueOnce(5);
    prismaMock.auditLog.findMany.mockResolvedValueOnce([
      {
        id: "aud_p2_1",
        seq: BigInt("9007199254740993"),
        actorUserId: "admin_decouple_1",
        action: "PAYMENT_RECORDED",
        entityType: "Bill",
        entityId: "b_1",
        details: { ok: true },
        createdAt: new Date("2026-12-18T01:00:00.000Z"),
      },
      {
        id: "aud_p2_2",
        seq: BigInt("9007199254740994"),
        actorUserId: "admin_decouple_1",
        action: "DISCHARGE_COMPLETED",
        entityType: "Discharge",
        entityId: "d_1",
        details: {},
        createdAt: new Date("2026-12-18T01:01:00.000Z"),
      },
    ]);
    prismaMock.auditExport.findFirst.mockResolvedValueOnce({
      lastRecordHash: "a".repeat(64),
      startSeq: 0,
      recordCount: 3,
    });
    prismaMock.auditExport.create.mockResolvedValueOnce({ id: "exp_meta_2" });

    const page2 = await exportAuditLogsSnapshot(adminActor, {
      limit: 1,
      cursor: "9007199254740990",
    });

    expect(() => JSON.stringify(page2)).not.toThrow();
    expect(page2.manifest.metadata.chainStartAnchor).toBe("a".repeat(64));
    expect(page2.manifest.integrity.firstSeq).toBe(3);
    expect(page2.manifest.integrity.lastSeq).toBe(3);
    expect(page2.nextCursor).toBe("9007199254740993");
    expect(page2.hasMore).toBe(true);
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it("projects listAuditLogs cleanly without raw BigInt seq columns", async () => {
    prismaMock.auditLog.findMany.mockResolvedValueOnce([
      {
        id: "aud_list_1",
        actorUserId: "admin_decouple_1",
        action: "DISCHARGE_DUES_OVERRIDE",
        entityType: "Discharge",
        entityId: "dis_1",
        details: {},
        createdAt: new Date("2026-12-18T02:00:00.000Z"),
        actor: {
          id: "admin_decouple_1",
          name: "Audit Admin",
          email: "admin@hims.demo",
          role: "ADMIN",
        },
      },
    ]);

    const rows = await listAuditLogs(adminActor, { page: 1, limit: 20 });
    expect(prismaMock.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.not.objectContaining({ seq: true }),
      })
    );
    expect(() => JSON.stringify({ logs: rows })).not.toThrow();
  });
});
