import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
const ownerPrisma = createTestPrismaClient({ max: 2 });

function roleUrl(role: string, password: string): string {
  const u = new URL(ownerUrl);
  u.username = role;
  u.password = password;
  return u.toString();
}

let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgA = `org_16be_a_${tag}`;
const facA = `fac_16be_a_${tag}`;
const orgB = `org_16be_b_${tag}`;
const facB = `fac_16be_b_${tag}`;
const userA = `usr_16be_a_${tag}`;
const patA = `pat_16be_a_${tag}`;

async function withTenant<T>(
  client: PrismaClient,
  organizationId: string,
  facilityId: string,
  fn: (tx: Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">) => Promise<T>
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_org_id', ${organizationId}, true), set_config('app.current_facility_id', ${facilityId}, true)`;
    return fn(tx);
  });
}

describe("Slice 16B-3/4 (#49) — Real PostgreSQL 18 EmergencyTransfer Triggers, Idempotency & RLS", () => {
  beforeAll(async () => {
    const appPw = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
    const audPw = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
    appPrisma = createPgPrismaClient(process.env.PG_APP_TEST_DATABASE_URL || roleUrl("hims_app", appPw), { max: 2 });
    auditReaderPrisma = createPgPrismaClient(
      process.env.PG_AUDIT_READER_TEST_DATABASE_URL || roleUrl("hims_audit_reader", audPw),
      { max: 1 }
    );

    await ownerPrisma.organization.createMany({
      data: [
        { id: orgA, name: `16BE Org A ${tag}`, slug: `org-16be-a-${tag}` },
        { id: orgB, name: `16BE Org B ${tag}`, slug: `org-16be-b-${tag}` },
      ],
    });
    await ownerPrisma.facility.createMany({
      data: [
        { id: facA, organizationId: orgA, code: `16EA_${tag}`, name: "Fac A" },
        { id: facB, organizationId: orgB, code: `16EB_${tag}`, name: "Fac B" },
      ],
    });
    await ownerPrisma.user.create({
      data: {
        id: userA,
        name: "Nurse 16BE",
        email: `n16be-${tag}@example.invalid`,
        passwordHash: "$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        role: "NURSE",
      },
    });
    await ownerPrisma.patient.create({
      data: {
        id: patA,
        organizationId: orgA,
        facilityId: facA,
        uhid: `UHID-16BE-${tag}`,
        fullName: "Synth 16BE Patient",
        ageYears: 39,
        gender: "OTHER",
        phone: "9000000030",
        address: "Synthetic Address",
        emergencyContactName: "Synth EC",
        emergencyContactPhone: "9000000031",
      },
    });
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
    await auditReaderPrisma.$disconnect();
    await ownerPrisma.$disconnect();
  });

  it("enforces idempotency uniqueness, acknowledgement gate, terminal lifecycle trigger, tenant RLS & zero audit_reader grants", async () => {
    const idem = `trf-idem-${tag}`;
    const [a, b] = await Promise.allSettled([
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.emergencyTransfer.create({
          data: {
            organizationId: orgA,
            facilityId: facA,
            patientId: patA,
            transferNumber: `TRF-1-${tag}`,
            idempotencyKey: idem,
            requestHash: "c".repeat(64),
            destinationLabel: "Apex Trauma Center",
            stabilizationChecklistJson: [],
            clinicalHandoffSummary: "Stable airway on O2",
            requestedById: userA,
          },
        })
      ),
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.emergencyTransfer.create({
          data: {
            organizationId: orgA,
            facilityId: facA,
            patientId: patA,
            transferNumber: `TRF-2-${tag}`,
            idempotencyKey: idem,
            requestHash: "c".repeat(64),
            destinationLabel: "Apex Trauma Center",
            stabilizationChecklistJson: [],
            clinicalHandoffSummary: "Stable airway on O2",
            requestedById: userA,
          },
        })
      ),
    ]);
    expect([a, b].filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect([a, b].filter((r) => r.status === "rejected")).toHaveLength(1);

    const created = ((a.status === "fulfilled" ? a.value : b.status === "fulfilled" ? b.value : null))!;
    // Reject RECEIVED_ACKNOWLEDGED without acknowledger + note
    await expect(
      ownerPrisma.$executeRawUnsafe(
        `UPDATE "EmergencyTransfer" SET "status" = 'RECEIVED_ACKNOWLEDGED' WHERE "id" = $1`,
        created.id
      )
    ).rejects.toThrow();

    // Valid ack -> ARRIVED -> block terminal reopen & version decrease
    await withTenant(appPrisma, orgA, facA, (tx) =>
      tx.emergencyTransfer.update({
        where: { id: created.id },
        data: {
          status: "ARRIVED",
          version: 2,
          acknowledgedById: userA,
          acknowledgedAt: new Date(),
          acknowledgementNote: "Received by trauma desk",
          arrivedAt: new Date(),
        },
      })
    );
    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "EmergencyTransfer" SET "status" = 'REQUESTED' WHERE "id" = $1`, created.id)
    ).rejects.toThrow(/ABORT:/);
    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "EmergencyTransfer" SET "version" = 1 WHERE "id" = $1`, created.id)
    ).rejects.toThrow(/ABORT:/);

    expect(await withTenant(appPrisma, orgB, facB, (tx) => tx.emergencyTransfer.findMany())).toHaveLength(0);
    await expect(auditReaderPrisma.emergencyTransfer.findMany()).rejects.toThrow(/permission denied/i);
  });
});
