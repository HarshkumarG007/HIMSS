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
const orgA = `org_16b_a_${tag}`;
const facA = `fac_16b_a_${tag}`;
const orgB = `org_16b_b_${tag}`;
const facB = `fac_16b_b_${tag}`;
const userA = `usr_16b_a_${tag}`;
const patA = `pat_16b_a_${tag}`;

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

describe("Slice 16B-1 (#48) — Real PostgreSQL 18 Affordability Constraints & RLS", () => {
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
        { id: orgA, name: `16B Org A ${tag}`, slug: `org-16b-a-${tag}` },
        { id: orgB, name: `16B Org B ${tag}`, slug: `org-16b-b-${tag}` },
      ],
    });
    await ownerPrisma.facility.createMany({
      data: [
        { id: facA, organizationId: orgA, code: `16BA_${tag}`, name: "Fac A" },
        { id: facB, organizationId: orgB, code: `16BB_${tag}`, name: "Fac B" },
      ],
    });
    await ownerPrisma.user.create({
      data: {
        id: userA,
        name: "Social Worker 16B",
        email: `sw16b-${tag}@example.invalid`,
        passwordHash: "$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        role: "RECEPTION",
      },
    });
    await ownerPrisma.patient.create({
      data: {
        id: patA,
        organizationId: orgA,
        facilityId: facA,
        uhid: `UHID-16B-${tag}`,
        fullName: "Synth 16B Patient",
        ageYears: 52,
        gender: "OTHER",
        phone: "9000000020",
        address: "Synthetic Address",
        emergencyContactName: "Synth EC",
        emergencyContactPhone: "9000000021",
      },
    });
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
    await auditReaderPrisma.$disconnect();
    await ownerPrisma.$disconnect();
  });

  it("enforces disbursed <= approved <= requested, official ref gate, tenant isolation & zero audit_reader grants", async () => {
    // Reject disbursed > approved
    await expect(
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.assistanceApplication.create({
          data: {
            organizationId: orgA,
            facilityId: facA,
            patientId: patA,
            applicationNumber: `AST-BAD1-${tag}`,
            schemeName: "AB-PMJAY",
            screeningSource: "Informational screen",
            requestedPaise: 100000,
            approvedPaise: 50000,
            disbursedPaise: 60000,
            createdById: userA,
          },
        })
      )
    ).rejects.toThrow();

    // Reject OFFICIAL_VERIFIED_EXTERNAL without reference ID
    await expect(
      withTenant(appPrisma, orgA, facA, (tx) =>
        tx.assistanceApplication.create({
          data: {
            organizationId: orgA,
            facilityId: facA,
            patientId: patA,
            applicationNumber: `AST-BAD2-${tag}`,
            schemeName: "AB-PMJAY",
            schemeVerificationStatus: "OFFICIAL_VERIFIED_EXTERNAL",
            screeningSource: "Informational screen",
            requestedPaise: 100000,
            createdById: userA,
          },
        })
      )
    ).rejects.toThrow();

    // Valid row visible in Org A, invisible in Org B
    await withTenant(appPrisma, orgA, facA, (tx) =>
      tx.assistanceApplication.create({
        data: {
          organizationId: orgA,
          facilityId: facA,
          patientId: patA,
          applicationNumber: `AST-OK-${tag}`,
          schemeName: "AB-PMJAY",
          screeningSource: "Informational screen",
          requestedPaise: 100000,
          approvedPaise: 70000,
          disbursedPaise: 20000,
          createdById: userA,
        },
      })
    );
    expect(await withTenant(appPrisma, orgB, facB, (tx) => tx.assistanceApplication.findMany())).toHaveLength(0);
    await expect(auditReaderPrisma.assistanceApplication.findMany()).rejects.toThrow(/permission denied/i);
  });
});
