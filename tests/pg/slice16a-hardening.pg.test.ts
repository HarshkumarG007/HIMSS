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
const orgA = `org_16ah_a_${tag}`;
const facA = `fac_16ah_a_${tag}`;
const orgB = `org_16ah_b_${tag}`;
const facB = `fac_16ah_b_${tag}`;
const userA = `usr_16ah_a_${tag}`;
const patA = `pat_16ah_a_${tag}`;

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

describe("Slice 16A Hardening (#47) — Real PostgreSQL 18 Triggers, Idempotency, CAS & RLS", () => {
  beforeAll(async () => {
    const explicitAppUrl = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReaderUrl = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;
    const appPw = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
    const audPw = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
    appPrisma = createPgPrismaClient(explicitAppUrl || roleUrl("hims_app", appPw), { max: 2 });
    auditReaderPrisma = createPgPrismaClient(
      explicitReaderUrl || roleUrl("hims_audit_reader", audPw),
      { max: 1 }
    );

    await ownerPrisma.organization.createMany({
      data: [
        { id: orgA, name: `16AH Org A ${tag}`, slug: `org-16ah-a-${tag}` },
        { id: orgB, name: `16AH Org B ${tag}`, slug: `org-16ah-b-${tag}` },
      ],
    });
    await ownerPrisma.facility.createMany({
      data: [
        { id: facA, organizationId: orgA, code: `16A_${tag}`, name: "Fac A" },
        { id: facB, organizationId: orgB, code: `16B_${tag}`, name: "Fac B" },
      ],
    });
    await ownerPrisma.user.create({
      data: {
        id: userA,
        name: "Dr 16AH",
        email: `dr16ah-${tag}@example.invalid`,
        passwordHash: "$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        role: "DOCTOR",
      },
    });
    await ownerPrisma.patient.create({
      data: {
        id: patA,
        organizationId: orgA,
        facilityId: facA,
        uhid: `UHID-16AH-${tag}`,
        fullName: "Synth 16AH Patient",
        ageYears: 45,
        gender: "OTHER",
        phone: "9000000016",
        address: "Synthetic Address",
        emergencyContactName: "Synth EC",
        emergencyContactPhone: "9000000017",
      },
    });
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
    await auditReaderPrisma.$disconnect();
    await ownerPrisma.$executeRawUnsafe(`DELETE FROM "ClinicalAlertEvent" WHERE "organizationId" IN ($1,$2)`, orgA, orgB).catch(() => {});
    await ownerPrisma.$executeRawUnsafe(`DELETE FROM "IntegrationOutboxEvent" WHERE "organizationId" IN ($1,$2)`, orgA, orgB).catch(() => {});
    await ownerPrisma.$executeRawUnsafe(`DELETE FROM "PatientReportedOutcome" WHERE "organizationId" IN ($1,$2)`, orgA, orgB).catch(() => {});
    await ownerPrisma.$executeRawUnsafe(`DELETE FROM "ClinicalAlert" WHERE "organizationId" IN ($1,$2)`, orgA, orgB).catch(() => {});
    await ownerPrisma.$executeRawUnsafe(`DELETE FROM "MedicationReconciliation" WHERE "organizationId" IN ($1,$2)`, orgA, orgB).catch(() => {});
    await ownerPrisma.$disconnect();
  });

  it("enforces idempotencyKey uniqueness across concurrent inserts and tenant-isolated RLS", async () => {
    const idem = `idem-16ah-${tag}`;
    const results = await Promise.allSettled([
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.clinicalAlert.create({
          data: {
            organizationId: orgA,
            facilityId: facA,
            patientId: patA,
            sourceKind: "ALLERGY",
            severity: "CRITICAL",
            code: "PEN_MATCH",
            message: "Penicillin conflict test",
            idempotencyKey: idem,
            requestHash: "a".repeat(64),
            createdById: userA,
          },
        })
      ),
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.clinicalAlert.create({
          data: {
            organizationId: orgA,
            facilityId: facA,
            patientId: patA,
            sourceKind: "ALLERGY",
            severity: "CRITICAL",
            code: "PEN_MATCH",
            message: "Penicillin conflict test",
            idempotencyKey: idem,
            requestHash: "a".repeat(64),
            createdById: userA,
          },
        })
      ),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);

    // Cross-tenant Org B sees 0 alerts from Org A
    const orgBVisible = await withTenant(appPrisma, orgB, facB, (tx) => tx.clinicalAlert.findMany());
    expect(orgBVisible).toHaveLength(0);
  });

  it("blocks invalid ClinicalAlert lifecycle transitions & version rollback and keeps ClinicalAlertEvent append-only", async () => {
    const alert = await withTenant(appPrisma, orgA, facA, async (tx) => {
      const a = await tx.clinicalAlert.create({
        data: {
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          sourceKind: "PRO_RED_FLAG",
          severity: "CRITICAL",
          code: "PRO_BREATHING",
          message: "Breathing difficulty reported",
          idempotencyKey: `idem-life-${tag}`,
          requestHash: "b".repeat(64),
          createdById: userA,
        },
      });
      await tx.clinicalAlertEvent.create({
        data: {
          organizationId: orgA,
          facilityId: facA,
          alertId: a.id,
          eventType: "CREATED",
          toStatus: "OPEN",
          note: "Initial alert",
          actorUserId: userA,
        },
      });
      return a;
    });

    // Simultaneous CAS update on version 1: exactly 1 succeeds, 1 gets count=0
    const [r1, r2] = await Promise.all([
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.clinicalAlert.updateMany({
          where: { id: alert.id, version: 1, status: { in: ["OPEN", "ESCALATED"] } },
          data: {
            status: "ACKNOWLEDGED",
            version: { increment: 1 },
            acknowledgedById: userA,
            acknowledgedAt: new Date(),
            acknowledgementNote: "Clinician 1 acknowledged",
          },
        })
      ),
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.clinicalAlert.updateMany({
          where: { id: alert.id, version: 1, status: { in: ["OPEN", "ESCALATED"] } },
          data: {
            status: "ESCALATED",
            version: { increment: 1 },
            escalationNote: "Clinician 2 escalated",
          },
        })
      ),
    ]);
    expect(r1.count + r2.count).toBe(1);

    // Direct SQL lifecycle guard rejects reverting closed/escalated alert back to OPEN
    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "ClinicalAlert" SET "status" = 'OPEN' WHERE "id" = $1`, alert.id)
    ).rejects.toThrow(/ABORT:/);

    // Direct SQL version rollback rejected
    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "ClinicalAlert" SET "version" = 0 WHERE "id" = $1`, alert.id)
    ).rejects.toThrow(/ABORT:/);

    // Direct SQL mutation/delete on ClinicalAlertEvent rejected by append-only trigger
    const evt = await ownerPrisma.clinicalAlertEvent.findFirstOrThrow({ where: { alertId: alert.id } });
    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "ClinicalAlertEvent" SET "note" = 'tampered' WHERE "id" = $1`, evt.id)
    ).rejects.toThrow();
    await expect(
      ownerPrisma.$executeRawUnsafe(`DELETE FROM "ClinicalAlertEvent" WHERE "id" = $1`, evt.id)
    ).rejects.toThrow();

    // hims_audit_reader holds ZERO grants on ClinicalAlertEvent
    await expect(auditReaderPrisma.clinicalAlertEvent.findMany()).rejects.toThrow(/permission denied/i);
  });

  it("blocks direct SQL UPDATE and DELETE on SIGNED MedicationReconciliation rows while allowing versioned amendments", async () => {
    const signed = await withTenant(appPrisma, orgA, facA, (tx) =>
      tx.medicationReconciliation.create({
        data: {
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          stage: "DISCHARGE",
          version: 1,
          status: "SIGNED",
          homeMedsJson: [{ name: "Aspirin", dose: "OD", status: "CONTINUE" }],
          activeMedsSnapshotJson: [],
          authoredById: userA,
          signedById: userA,
          signedAt: new Date(),
        },
      })
    );

    await expect(
      ownerPrisma.$executeRawUnsafe(`UPDATE "MedicationReconciliation" SET "discrepancyNotes" = 'tamper' WHERE "id" = $1`, signed.id)
    ).rejects.toThrow(/immutable/i);
    await expect(
      ownerPrisma.$executeRawUnsafe(`DELETE FROM "MedicationReconciliation" WHERE "id" = $1`, signed.id)
    ).rejects.toThrow(/immutable/i);

    const amendment = await withTenant(appPrisma, orgA, facA, (tx) =>
      tx.medicationReconciliation.create({
        data: {
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          stage: "DISCHARGE",
          version: 2,
          supersedesMedRecId: signed.id,
          status: "DRAFT",
          homeMedsJson: [{ name: "Aspirin", dose: "OD", status: "HOLD" }],
          activeMedsSnapshotJson: [],
          discrepancyNotes: "Amendment after clinical review",
          authoredById: userA,
        },
      })
    );
    expect(amendment.version).toBe(2);
    expect(amendment.supersedesMedRecId).toBe(signed.id);
  });
});
