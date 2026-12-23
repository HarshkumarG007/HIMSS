import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import {
  addBillItem,
  createBill,
  recordPaymentWithStatus,
} from "@/services/billing-service";
import { prisma } from "@/lib/prisma";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma: ReturnType<typeof createPgPrismaClient> | undefined;

const tag = randomUUID().slice(0, 8);
const orgId = `org_e3a1_${tag}`;
const facId = `fac_e3a1_${tag}`;
const facCode = `E3A${tag.slice(0, 5).toUpperCase()}`;

let adminUser!: AuthenticatedUser;
let adminUserId = "";
let patientId = "";

describe("Batch E3-A.1 — Five Real PostgreSQL 18 Invariant Regression Tests (hims_app)", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    if (!explicitApp) {
      throw new Error("Set PG_APP_TEST_DATABASE_URL to hims_app direct URL");
    }
    appPrisma = createPgPrismaClient(explicitApp, { max: 4, connectionTimeoutMillis: 15_000 });

    // Verify singleton `prisma` used by billing-service truly connects as non-BYPASSRLS `hims_app`
    const runtimeRole = await prisma.$queryRaw<
      Array<{ current_user: string; rolbypassrls: boolean }>
    >`
      SELECT current_user, r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `;
    if (runtimeRole[0]?.current_user !== "hims_app" || runtimeRole[0]?.rolbypassrls !== false) {
      throw new Error(
        `DATABASE_URL must point to least-privilege hims_app (got ${runtimeRole[0]?.current_user ?? "unknown"}, rolbypassrls=${String(runtimeRole[0]?.rolbypassrls)})`
      );
    }

    const pwHash = await hashPassword("E3a1Test@123");
    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({
        data: { id: orgId, slug: `e3a1-${tag}`, name: "E3A1 Test Hospital" },
      });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: facCode, name: "E3A1 Main", timezone: "Asia/Kolkata" },
      });
      const adm = await tx.user.create({
        data: { name: "E3A1 Admin", email: `e3a1.adm.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      adminUserId = adm.id;
      await tx.facilityMembership.create({
        data: { userId: adm.id, organizationId: orgId, facilityId: facId, role: "ADMIN", active: true },
      });
      const pat = await tx.patient.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          uhid: `HIMS-E3A1-${tag}`,
          fullName: "E3A1 Billing Patient",
          canonicalName: "e3a1 billing patient",
          ageYears: 40,
          gender: "MALE",
          phone: "9844455501",
          canonicalPhone: "9844455501",
          address: "Synthetic",
          emergencyContactName: "EC",
          emergencyContactPhone: "9844455501",
        },
      });
      patientId = pat.id;
      adminUser = {
        id: adm.id,
        name: adm.name,
        email: adm.email,
        role: "ADMIN",
        active: true,
        organizationId: orgId,
        facilityId: facId,
      };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: orgId } });
        await tx.payment.deleteMany({ where: { organizationId: orgId } });
        await tx.billItem.deleteMany({ where: { organizationId: orgId } });
        await tx.bill.deleteMany({ where: { organizationId: orgId } });
        await tx.patient.deleteMany({ where: { organizationId: orgId } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgId } });
        if (adminUserId) {
          await tx.user.deleteMany({ where: { id: adminUserId } });
        }
        await tx.facility.deleteMany({ where: { organizationId: orgId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      });
    } finally {
      await appPrisma?.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. billing overflow (3 x ₹1 Cr & 2 x ₹1 Cr @ 18% GST) returns 422 BILL_TOTAL_OVERFLOW cleanly under hims_app", async () => {
    const bill = await createBill(
      { patientId, discountPaise: 0, taxRateBps: 0, items: [] },
      adminUser
    );
    await addBillItem(
      bill.id,
      { category: "PROCEDURE", description: "Line 1", quantity: 10, unitPricePaise: 100_000_000 },
      adminUser
    );
    await addBillItem(
      bill.id,
      { category: "PROCEDURE", description: "Line 2", quantity: 10, unitPricePaise: 100_000_000 },
      adminUser
    );

    await expect(
      addBillItem(
        bill.id,
        { category: "PROCEDURE", description: "Line 3", quantity: 10, unitPricePaise: 100_000_000 },
        adminUser
      )
    ).rejects.toMatchObject({ statusCode: 422, code: "BILL_TOTAL_OVERFLOW" });

    expect(
      await ownerPrisma.billItem.count({ where: { organizationId: orgId, billId: bill.id } })
    ).toBe(2);

    await expect(
      createBill(
        {
          patientId,
          discountPaise: 0,
          taxRateBps: 1800,
          items: [
            { category: "PROCEDURE", description: "GST Line 1", quantity: 10, unitPricePaise: 100_000_000 },
            { category: "PROCEDURE", description: "GST Line 2", quantity: 10, unitPricePaise: 100_000_000 },
          ],
        },
        adminUser
      )
    ).rejects.toMatchObject({ statusCode: 422, code: "BILL_TOTAL_OVERFLOW" });
  });

  it("2. public.next_uhid_seq(2036) dynamically provisions and succeeds under hims_app", async () => {
    const rows = await appPrisma!.$queryRaw<Array<{ seq: bigint }>>`
      SELECT public.next_uhid_seq(2036)::bigint AS seq
    `;
    expect(Number(rows[0]?.seq ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it("3. unset-GUC SELECT count(*) FROM Patient under hims_app fails closed to zero rows", async () => {
    const unsetRows = await appPrisma!.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT count(*)::bigint AS cnt FROM "Patient"
    `;
    expect(Number(unsetRows[0]?.cnt ?? -1)).toBe(0);

    const scopedCount = await appPrisma!.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgId}, true),
               set_config('app.current_facility_id', ${facId}, true)
      `;
      const rows = await tx.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT count(*)::bigint AS cnt FROM "Patient"
      `;
      return Number(rows[0]?.cnt ?? 0);
    });
    expect(scopedCount).toBe(1);
  });

  it("4. revoked FacilityMembership causes load_session_user_context to return active=false under hims_app", async () => {
    const before = await appPrisma!.$queryRaw<Array<{ active: boolean }>>`
      SELECT active FROM public.load_session_user_context(${adminUserId}, ${orgId}, ${facId})
    `;
    expect(before[0]?.active).toBe(true);

    await ownerPrisma.facilityMembership.updateMany({
      where: { userId: adminUserId, organizationId: orgId, facilityId: facId },
      data: { active: false },
    });
    try {
      const after = await appPrisma!.$queryRaw<Array<{ active: boolean }>>`
        SELECT active FROM public.load_session_user_context(${adminUserId}, ${orgId}, ${facId})
      `;
      expect(after[0]?.active).toBe(false);
    } finally {
      await ownerPrisma.facilityMembership.updateMany({
        where: { userId: adminUserId, organizationId: orgId, facilityId: facId },
        data: { active: true },
      });
    }
  });

  it("5. two concurrent refunds cannot over-refund under hims_app (strictly 1 succeeds, 1 rejected)", async () => {
    const bill = await createBill(
      {
        patientId,
        discountPaise: 0,
        taxRateBps: 0,
        items: [{ category: "PROCEDURE", description: "Deposit Item", quantity: 1, unitPricePaise: 100_000 }],
      },
      adminUser
    );
    await recordPaymentWithStatus(
      bill.id,
      {
        kind: "PAYMENT",
        amountPaise: 100_000,
        mode: "CASH",
        idempotencyKey: `e3a1-pay-${tag}`,
      },
      adminUser
    );

    const results = await runWithBarrier([
      () =>
        recordPaymentWithStatus(
          bill.id,
          {
            kind: "REFUND",
            amountPaise: 60_000,
            mode: "CASH",
            reason: "Concurrent refund A",
            idempotencyKey: `e3a1-ref-a-${tag}`,
          },
          adminUser
        ),
      () =>
        recordPaymentWithStatus(
          bill.id,
          {
            kind: "REFUND",
            amountPaise: 60_000,
            mode: "CASH",
            reason: "Concurrent refund B",
            idempotencyKey: `e3a1-ref-b-${tag}`,
          },
          adminUser
        ),
    ]);

    const succeeded = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: "REFUND_EXCEEDS_PAID" });

    const finalBill = await ownerPrisma.bill.findUniqueOrThrow({ where: { id: bill.id } });
    expect(finalBill.amountPaidPaise).toBe(40_000);
    expect(finalBill.balancePaise).toBe(60_000);
    expect(finalBill.paymentStatus).toBe("PARTIALLY_PAID");
  });
});
