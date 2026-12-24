import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeDocumentSnapshotDigest,
  splitTaxPaise,
} from "@/lib/print-document";

const { mockAuditCreate, mockBillFindFirst, mockConsultationFindFirst, mockAllergyFindMany } =
  vi.hoisted(() => ({
    mockAuditCreate: vi.fn().mockResolvedValue({ id: "aud_1" }),
    mockBillFindFirst: vi.fn(),
    mockConsultationFindFirst: vi.fn(),
    mockAllergyFindMany: vi.fn().mockResolvedValue([]),
  }));

vi.mock("@/lib/prisma", () => ({
  withTenantTransaction: vi.fn(async (_tenant: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      bill: { findFirst: mockBillFindFirst },
      consultation: { findFirst: mockConsultationFindFirst },
      patientAllergy: { findMany: mockAllergyFindMany },
      auditLog: { create: mockAuditCreate },
    })
  ),
}));

import { getBillPrintData, getConsultationPrintData } from "@/services/print-service";

describe("Slice 2 — Immutable Printable Clinical & Billing Snapshots", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("computes deterministic canonical SHA-256 digests and detects single-field or addendum mutations", () => {
    const base = {
      id: "con_1",
      diagnosis: "Viral URI",
      prescriptions: [{ id: "rx_1", medicineName: "Paracetamol" }],
      amendments: [],
    };
    const reordered = {
      amendments: [],
      prescriptions: [{ medicineName: "Paracetamol", id: "rx_1" }],
      diagnosis: "Viral URI",
      id: "con_1",
    };

    const d1 = computeDocumentSnapshotDigest("CONSULTATION", base);
    const d2 = computeDocumentSnapshotDigest("CONSULTATION", reordered);
    expect(d1).toMatch(/^[0-9a-f]{64}$/);
    expect(d1).toBe(d2);

    const amended = {
      ...base,
      amendments: [{ id: "am_1", amendmentText: "Added hydration guidance" }],
    };
    const d3 = computeDocumentSnapshotDigest("CONSULTATION", amended);
    expect(d3).not.toBe(d1);

    const otherType = computeDocumentSnapshotDigest("DISCHARGE", base);
    expect(otherType).not.toBe(d1);
  });

  it("splits GST integer paise cleanly across CGST and SGST with zero floating-point drift", () => {
    expect(splitTaxPaise(1800, 1800)).toEqual({
      taxPaise: 1800,
      taxRateBps: 1800,
      cgstPaise: 900,
      sgstPaise: 900,
      cgstRateLabel: "9%",
      sgstRateLabel: "9%",
    });
    const odd = splitTaxPaise(101, 500);
    expect(odd.cgstPaise + odd.sgstPaise).toBe(101);
    expect(odd.cgstRateLabel).toBe("2.50%");
    expect(odd.sgstRateLabel).toBe("2.50%");
    expect(splitTaxPaise(-50, 1800).taxPaise).toBe(0);
  });

  it("enforces RBAC denials on print loaders (DOCTOR denied bill print, RECEPTION denied consultation print)", async () => {
    await expect(
      getBillPrintData("bill_1", {
        id: "u_doc",
        name: "Dr One",
        email: "doc@example.invalid",
        role: "DOCTOR",
        active: true,
        organizationId: "org_1",
        facilityId: "fac_1",
        doctorId: "doc_1",
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      getConsultationPrintData("con_1", {
        id: "u_rec",
        name: "Rec One",
        email: "rec@example.invalid",
        role: "RECEPTION",
        active: true,
        organizationId: "org_1",
        facilityId: "fac_1",
      })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("writes zero-PHI PRINT_VIEW audit records containing IDs and snapshotDigest only", async () => {
    mockBillFindFirst.mockResolvedValue({
      id: "bill_1",
      billNumber: "INV-2026-0001",
      patientId: "pat_1",
      subtotalPaise: 10000,
      discountPaise: 0,
      taxRateBps: 1800,
      taxPaise: 1800,
      grandTotalPaise: 11800,
      amountPaidPaise: 11800,
      balancePaise: 0,
      paymentStatus: "PAID",
      createdAt: new Date("2026-12-24T00:00:00Z"),
      organization: { id: "org_1", name: "Test Org", slug: "test-org" },
      facility: { id: "fac_1", code: "MAIN", name: "Main", timezone: "Asia/Kolkata" },
      patient: { id: "pat_1", uhid: "HIMS-1", fullName: "Sensitive Patient Name", ageYears: 34, gender: "FEMALE" },
      admission: null,
      items: [],
      payments: [],
    });

    const result = await getBillPrintData("bill_1", {
      id: "u_adm",
      name: "Admin",
      email: "adm@example.invalid",
      role: "ADMIN",
      active: true,
      organizationId: "org_1",
      facilityId: "fac_1",
    });

    expect(mockAuditCreate).toHaveBeenCalledTimes(1);
    const auditArg = mockAuditCreate.mock.calls[0][0].data;
    expect(auditArg.action).toBe("PRINT_VIEW");
    expect(auditArg.entityType).toBe("Bill");
    expect(auditArg.details.snapshotDigest).toBe(result.snapshotDigest);
    expect(JSON.stringify(auditArg.details)).not.toContain("Sensitive Patient Name");
  });

  it("protects /print routes at the edge (proxy.ts), disables browser caching (next.config.ts), and keeps zero inline styles", () => {
    const proxySrc = fs.readFileSync(path.resolve(process.cwd(), "src/proxy.ts"), "utf8");
    expect(proxySrc).toContain('"/print"');

    const nextCfg = fs.readFileSync(path.resolve(process.cwd(), "next.config.ts"), "utf8");
    expect(nextCfg).toContain('source: "/print/(.*)"');
    expect(nextCfg).toContain("no-store, no-cache, must-revalidate, private");
    expect(nextCfg).toContain("noindex, nofollow");

    for (const rel of [
      "src/app/(print)/print/consultations/[id]/page.tsx",
      "src/app/(print)/print/bills/[id]/page.tsx",
      "src/app/(print)/print/discharges/[id]/page.tsx",
      "src/app/(print)/print/consents/[id]/page.tsx",
    ]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(src).not.toContain("style={{");
      expect(src).toContain('export const dynamic = "force-dynamic";');
    }
  });
});
