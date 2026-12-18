import { readFileSync } from "node:fs";
import path from "node:path";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computePaymentRequestHash } from "@/services/billing-service";
import { DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
const ownerPrisma = createTestPrismaClient();

let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;
let usingDedicatedRoleConnections = false;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "postgres", "db", "hims_postgres"]);

function deriveLocalRoleUrl(baseUrl: string, role: string, password: string): string {
  const parsed = new URL(baseUrl);
  parsed.username = role;
  parsed.password = password;
  return parsed.toString();
}

async function execAsApp<T>(fn: (client: Prisma.TransactionClient | PrismaClient) => Promise<T>): Promise<T> {
  if (usingDedicatedRoleConnections) {
    return appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
          set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
      `;
      return fn(tx);
    });
  }
  return ownerPrisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE "hims_app"');
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
        set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
    `;
    return fn(tx);
  });
}

async function execAsAuditReader<T>(
  fn: (client: Prisma.TransactionClient | PrismaClient) => Promise<T>
): Promise<T> {
  if (usingDedicatedRoleConnections) {
    return auditReaderPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
          set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
      `;
      return fn(tx);
    });
  }
  return ownerPrisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE "hims_audit_reader"');
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
        set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
    `;
    return fn(tx);
  });
}

async function expectSqlDenied(
  runner: (sqlRunner: Prisma.TransactionClient | PrismaClient) => Promise<unknown>,
  roleMode: "app" | "reader"
) {
  const invoke = () =>
    roleMode === "app"
      ? execAsApp((c) => runner(c))
      : execAsAuditReader((c) => runner(c));

  await expect(invoke()).rejects.toThrow(
    /42501|permission denied|must be owner|AuditLog is append-only|not superuser/i
  );
}

async function hasTablePrivilege(
  role: "hims_app" | "hims_audit_reader",
  tableName: "AuditExport" | "AuditLog",
  privilege: "SELECT" | "INSERT" | "UPDATE" | "DELETE"
): Promise<boolean> {
  const rows = await ownerPrisma.$queryRaw<Array<{ allowed: boolean }>>`
    SELECT pg_catalog.has_table_privilege(
      ${role},
      ${`public."${tableName}"`},
      ${privilege}
    ) AS allowed
  `;
  return Boolean(rows[0]?.allowed);
}

const cleanupPatientIds: string[] = [];
const cleanupBillIds: string[] = [];
const cleanupAdmissionIds: string[] = [];
const cleanupAppointmentIds: string[] = [];
const cleanupConsultationIds: string[] = [];
const cleanupDischargeIds: string[] = [];
const cleanupAuditIds: string[] = [];
const cleanupBedIds: string[] = [];
const cleanupWardIds: string[] = [];
const cleanupLoginKeys: string[] = [];

describe("Milestone 02 — Real PostgreSQL Privilege Separation & Least-Privilege Runtime", () => {
  beforeAll(async () => {
    const parsed = new URL(ownerUrl);
    const isLocal = LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
    const explicitAppUrl = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReaderUrl = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;

    if (isLocal && (!explicitAppUrl || !explicitReaderUrl)) {
      const appPassword = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
      const auditPassword = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
      await ownerPrisma.$executeRawUnsafe(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
            EXECUTE format('CREATE ROLE "hims_app" LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION', '${appPassword.replace(/'/g, "''")}');
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
            EXECUTE format('CREATE ROLE "hims_audit_reader" LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION', '${auditPassword.replace(/'/g, "''")}');
          END IF;
        END $$;
      `);
      const sql = readFileSync(
        path.resolve(process.cwd(), "prisma/sql/privilege-separation.sql"),
        "utf8"
      );
      await ownerPrisma.$executeRawUnsafe(sql);

      appPrisma = createPgPrismaClient(deriveLocalRoleUrl(ownerUrl, "hims_app", appPassword));
      auditReaderPrisma = createPgPrismaClient(
        deriveLocalRoleUrl(ownerUrl, "hims_audit_reader", auditPassword)
      );
      usingDedicatedRoleConnections = true;
    } else if (explicitAppUrl && explicitReaderUrl) {
      appPrisma = createPgPrismaClient(explicitAppUrl);
      auditReaderPrisma = createPgPrismaClient(explicitReaderUrl);
      usingDedicatedRoleConnections = true;
    }
  });

  afterAll(async () => {
    if (usingDedicatedRoleConnections) {
      await Promise.all([appPrisma.$disconnect(), auditReaderPrisma.$disconnect()]);
    }

    await ownerPrisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        if (cleanupAuditIds.length > 0) {
          await tx.auditLog.deleteMany({ where: { id: { in: cleanupAuditIds } } });
        }
        if (cleanupDischargeIds.length > 0) {
          await tx.discharge.deleteMany({ where: { id: { in: cleanupDischargeIds } } });
        }
        if (cleanupBillIds.length > 0) {
          await tx.payment.deleteMany({ where: { billId: { in: cleanupBillIds } } });
          await tx.billItem.deleteMany({ where: { billId: { in: cleanupBillIds } } });
          await tx.bill.deleteMany({ where: { id: { in: cleanupBillIds } } });
        }
        if (cleanupAdmissionIds.length > 0) {
          await tx.admission.deleteMany({ where: { id: { in: cleanupAdmissionIds } } });
        }
        if (cleanupConsultationIds.length > 0) {
          await tx.prescriptionItem.deleteMany({
            where: { consultationId: { in: cleanupConsultationIds } },
          });
          await tx.consultation.deleteMany({ where: { id: { in: cleanupConsultationIds } } });
        }
        if (cleanupAppointmentIds.length > 0) {
          await tx.appointment.deleteMany({ where: { id: { in: cleanupAppointmentIds } } });
        }
        if (cleanupPatientIds.length > 0) {
          await tx.patient.deleteMany({ where: { id: { in: cleanupPatientIds } } });
        }
        if (cleanupBedIds.length > 0) {
          await tx.bed.deleteMany({ where: { id: { in: cleanupBedIds } } });
        }
        if (cleanupWardIds.length > 0) {
          await tx.ward.deleteMany({ where: { id: { in: cleanupWardIds } } });
        }
        if (cleanupLoginKeys.length > 0) {
          await tx.loginAttempt.deleteMany({ where: { key: { in: cleanupLoginKeys } } });
        }
      },
      { maxWait: 10000, timeout: 45000 }
    );

    await ownerPrisma.$disconnect();
  });

  it("enforces fail-closed catalog invariants (PUBLIC revoked, no default ACL leaks, safe role flags)", async () => {
    const [roles, publicTables, publicSchema, defaultAcls] = await Promise.all([
      ownerPrisma.$queryRaw<
        Array<{ rolname: string; rolsuper: boolean; rolcreaterole: boolean; rolcreatedb: boolean; rolbypassrls: boolean }>
      >`
        SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls
        FROM pg_roles
        WHERE rolname IN ('hims_app', 'hims_audit_reader')
      `,
      ownerPrisma.$queryRaw<Array<{ table_name: string }>>`
        SELECT table_name
        FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND grantee = 'PUBLIC'
      `,
      ownerPrisma.$queryRaw<Array<{ public_usage: boolean; app_create: boolean; reader_create: boolean }>>`
        SELECT
          has_schema_privilege('public', 'public', 'USAGE') AS public_usage,
          has_schema_privilege('hims_app', 'public', 'CREATE') AS app_create,
          has_schema_privilege('hims_audit_reader', 'public', 'CREATE') AS reader_create
      `,
      ownerPrisma.$queryRaw<Array<{ acl: string }>>`
        SELECT defaclacl::text AS acl
        FROM pg_default_acl
        WHERE defaclnamespace = 'public'::regnamespace
          AND (defaclacl::text LIKE '%hims_app=%' OR defaclacl::text LIKE '%hims_audit_reader=%')
      `,
    ]);

    expect(roles).toHaveLength(2);
    for (const r of roles) {
      expect(r.rolsuper || r.rolcreaterole || r.rolcreatedb || r.rolbypassrls).toBe(false);
    }
    expect(publicTables).toHaveLength(0);
    expect(publicSchema[0]).toEqual({
      public_usage: false,
      app_create: false,
      reader_create: false,
    });
    expect(defaultAcls).toHaveLength(0);
  });

  it("blocks hims_app from mutating/deleting AuditLog, Payment, Consultation, PrescriptionItem, and Discharge", async () => {
    const ts = Date.now();
    const seededPayment = await ownerPrisma.payment.findFirstOrThrow({ select: { id: true } });

    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`UPDATE "AuditLog" SET "action" = 'TAMPERED' WHERE 1 = 0`),
      "app"
    );
    await expectSqlDenied((c) => c.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE 1 = 0`), "app");
    await expectSqlDenied(async (c) => {
      if ("$transaction" in c && typeof c.$transaction === "function") {
        await c.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
          await tx.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE 1 = 0`);
        });
      } else {
        await c.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await c.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE 1 = 0`);
      }
    }, "app");
    await expectSqlDenied((c) => c.$executeRawUnsafe(`TRUNCATE TABLE "AuditLog"`), "app");

    await expectSqlDenied(
      (c) =>
        c.$executeRawUnsafe(
          `UPDATE "Payment" SET "amountPaise" = 1 WHERE "id" = '${seededPayment.id}'`
        ),
      "app"
    );
    await expectSqlDenied((c) => c.$executeRawUnsafe(`DELETE FROM "Payment" WHERE 1 = 0`), "app");

    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`UPDATE "Consultation" SET "diagnosis" = 'X' WHERE 1 = 0`),
      "app"
    );
    await expectSqlDenied((c) => c.$executeRawUnsafe(`DELETE FROM "Consultation" WHERE 1 = 0`), "app");

    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`UPDATE "PrescriptionItem" SET "medicineName" = 'X' WHERE 1 = 0`),
      "app"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`DELETE FROM "PrescriptionItem" WHERE 1 = 0`),
      "app"
    );

    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`UPDATE "Discharge" SET "diagnosis" = 'X' WHERE 1 = 0`),
      "app"
    );
    await expectSqlDenied((c) => c.$executeRawUnsafe(`DELETE FROM "Discharge" WHERE 1 = 0`), "app");

    // Verify trg_audit_log_immutable also blocks raw UPDATE and normal DELETE even under owner credentials (without purge GUC)
    const ownerProbeAudit = await ownerPrisma.auditLog.create({
      data: {
        id: `priv-owner-probe-${ts}`,
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        action: "PRIVILEGE_TRIGGER_PROBE",
        entityType: "AuditLog",
        entityId: "owner-trigger-probe",
        details: { source: "trigger-verification" },
      },
    });
    cleanupAuditIds.push(ownerProbeAudit.id);

    await expect(
      ownerPrisma.$executeRawUnsafe(
        `UPDATE "AuditLog" SET "action" = 'OWNER_TAMPER' WHERE "id" = '${ownerProbeAudit.id}'`
      )
    ).rejects.toThrow(/AuditLog is append-only/i);
    await expect(
      ownerPrisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "id" = '${ownerProbeAudit.id}'`)
    ).rejects.toThrow(/AuditLog is append-only/i);
  });

  it("blocks hims_app from DELETE on non-deletable tables, DDL, _prisma_migrations, and trigger tampering", async () => {
    const protectedTables = [
      "User",
      "Patient",
      "Doctor",
      "Appointment",
      "Ward",
      "Bed",
      "Admission",
      "Bill",
      "AuditExport",
    ];
    for (const table of protectedTables) {
      await expectSqlDenied(
        (c) => c.$executeRawUnsafe(`DELETE FROM "${table}" WHERE 1 = 0`),
        "app"
      );
    }

    await expectSqlDenied((c) => c.$queryRawUnsafe(`SELECT count(*) FROM "_prisma_migrations"`), "app");
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`CREATE TABLE public."rogue_runtime_table" (id text)`),
      "app"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`ALTER TABLE "Payment" ADD COLUMN "rogueCol" text`),
      "app"
    );
    await expectSqlDenied(
      (c) =>
        c.$executeRawUnsafe(
          `ALTER TABLE "AuditLog" DISABLE TRIGGER trg_audit_log_immutable`
        ),
      "app"
    );
    await expectSqlDenied(
      (c) =>
        c.$executeRawUnsafe(`DROP TRIGGER trg_audit_log_immutable ON "AuditLog"`),
      "app"
    );
  });

  it("enforces strict AuditLog + AuditExport SELECT-only scope on hims_audit_reader (zero PII or mutation access)", async () => {
    const auditRows = await execAsAuditReader((c) =>
      c.$queryRaw<Array<{ total: number }>>`SELECT count(*)::int AS total FROM "AuditLog"`
    );
    expect(auditRows[0]?.total).toBeGreaterThanOrEqual(0);

    const exportRows = await execAsAuditReader((c) =>
      c.$queryRaw<Array<{ total: number }>>`SELECT count(*)::int AS total FROM "AuditExport"`
    );
    expect(exportRows[0]?.total).toBeGreaterThanOrEqual(0);

    for (const restrictedTable of [
      "User",
      "Patient",
      "Consultation",
      "PrescriptionItem",
      "Payment",
      "Bill",
      "Admission",
      "LoginAttempt",
      "_prisma_migrations",
    ]) {
      await expectSqlDenied(
        (c) => c.$queryRawUnsafe(`SELECT count(*) FROM "${restrictedTable}"`),
        "reader"
      );
    }

    await expectSqlDenied(
      (c) =>
        c.$executeRawUnsafe(
          `INSERT INTO "AuditLog" ("id", "action", "entityType", "entityId") VALUES ('aud-rogue', 'X', 'X', 'X')`
        ),
      "reader"
    );
    await expectSqlDenied((c) => c.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE 1 = 0`), "reader");
    await expectSqlDenied((c) => c.$executeRawUnsafe(`DELETE FROM "AuditExport" WHERE 1 = 0`), "reader");
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`UPDATE "AuditExport" SET "status" = 'TAMPERED' WHERE 1 = 0`),
      "reader"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`CREATE TABLE public."rogue_reader_table" (id text)`),
      "reader"
    );
  });

  it("executes complete runtime clinical, locking, billing, idempotent payment & discharge workflow cleanly as hims_app", async () => {
    const ts = Date.now();
    const rec = await execAsApp((c) =>
      c.user.findUniqueOrThrow({ where: { email: "reception@hims.demo" } })
    );
    const doc = await execAsApp((c) =>
      c.doctor.findFirstOrThrow({
        where: { active: true },
        include: { user: { select: { id: true } } },
      })
    );

    // 1. LoginAttempt permitted upsert + permitted DELETE
    const loginKey = `priv-test:${ts}`;
    cleanupLoginKeys.push(loginKey);
    await execAsApp(async (c) => {
      await c.loginAttempt.upsert({
        where: { key: loginKey },
        update: { failures: { increment: 1 } },
        create: { key: loginKey, failures: 1 },
      });
      await c.loginAttempt.deleteMany({ where: { key: loginKey } });
    });

    // 2. Patient registration (advisory lock + lock-free per-year next_uhid_seq + AuditLog) + zero CREATE privilege assertion
    const pat = await execAsApp(async (c) => {
      const [privRow] = await c.$queryRaw<Array<{ has_create: boolean }>>`
        SELECT has_schema_privilege('hims_app', 'public', 'CREATE') AS has_create
      `;
      expect(privRow?.has_create).toBe(false);
      await c.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`priv_pat_${ts}`}, 0))) AS _l`;
      const seqRows = await c.$queryRaw<Array<{ seq: bigint }>>`SELECT public.next_uhid_seq(2026)::bigint AS seq`;
      expect(Number(seqRows[0]?.seq ?? 0)).toBeGreaterThan(0);
      const nextYearSeq = await c.$queryRaw<Array<{ seq: bigint }>>`SELECT public.next_uhid_seq(2027)::bigint AS seq`;
      expect(Number(nextYearSeq[0]?.seq ?? 0)).toBeGreaterThan(0);
      const created = await c.patient.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-pat-${ts}`,
          uhid: `PRIV-PAT-${ts}`,
          fullName: `Privilege Test Patient ${ts}`,
          canonicalName: `privilege test patient ${ts}`,
          ageYears: 37,
          gender: "FEMALE",
          phone: `+91-97999-${String(ts).slice(-5)}`,
          canonicalPhone: `97999${String(ts).slice(-5)}`,
          address: "42 Least Privilege Way",
          emergencyContactName: "Guardian",
          emergencyContactPhone: "+91-98000-00012",
        },
      });
      const updated = await c.patient.update({
        where: { id: created.id },
        data: { address: "43 Least Privilege Way" },
      });
      return updated;
    });
    cleanupPatientIds.push(pat.id);

    // 3. Appointment create + FOR UPDATE + status update
    const appt = await execAsApp(async (c) => {
      const created = await c.appointment.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-appt-${ts}`,
          patientId: pat.id,
          doctorId: doc.id,
          department: doc.department,
          scheduledAt: new Date(ts + 86_400_000),
          reason: "Least-privilege workflow probe",
          createdById: rec.id,
        },
      });
      await c.$queryRaw`SELECT "id" FROM "Appointment" WHERE "id" = ${created.id} FOR UPDATE`;
      return c.appointment.update({
        where: { id: created.id },
        data: { status: "COMPLETED" },
      });
    });
    cleanupAppointmentIds.push(appt.id);

    // 4. Append-only Consultation + nested PrescriptionItem
    const consult = await execAsApp((c) =>
      c.consultation.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-cons-${ts}`,
          appointmentId: appt.id,
          patientId: pat.id,
          doctorId: doc.id,
          authoredByUserId: doc.user?.id ?? rec.id,
          symptoms: "Synthetic evaluation symptom",
          diagnosis: "Privilege boundary verified",
          notes: "Synthetic runtime role note",
          advice: "Rest and hydration",
          prescriptions: {
            create: [
              {
                organizationId: DEFAULT_ORG_ID,
                facilityId: DEFAULT_FACILITY_ID,
                medicineName: "Paracetamol 500mg",
                dosage: "1 tab",
                frequency: "BID",
                duration: "3 days",
              },
            ],
          },
        },
      })
    );
    cleanupConsultationIds.push(consult.id);

    // 5. Ward + Bed + Admission (FOR UPDATE NOWAIT) + Bill + BillItem permitted UPDATE/DELETE
    const ward = await execAsApp((c) =>
      c.ward.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-ward-${ts}`,
          name: `PrivWard-${ts}`,
          type: "GENERAL",
          dailyRatePaise: 100_000,
        },
      })
    );
    cleanupWardIds.push(ward.id);

    const bed = await execAsApp((c) =>
      c.bed.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-bed-${ts}`,
          wardId: ward.id,
          roomNumber: `PR-${String(ts).slice(-4)}`,
          bedNumber: `PB-${ts}`,
          type: "GENERAL",
          status: "AVAILABLE",
          dailyRatePaise: 100_000,
        },
      })
    );
    cleanupBedIds.push(bed.id);

    const { admission, bill } = await execAsApp(async (c) => {
      await c.$queryRaw`SELECT "id" FROM "Bed" WHERE "id" = ${bed.id} FOR UPDATE NOWAIT`;
      await c.bed.update({ where: { id: bed.id }, data: { status: "OCCUPIED" } });
      const adm = await c.admission.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-adm-${ts}`,
          patientId: pat.id,
          bedId: bed.id,
          attendingDoctorId: doc.id,
          department: doc.department,
          reason: "Privilege verification admission",
          createdById: rec.id,
        },
      });
      const billSeqRows = await c.$queryRaw<Array<{ seq: bigint }>>`SELECT public.next_bill_seq(2026)::bigint AS seq`;
      expect(Number(billSeqRows[0]?.seq ?? 0)).toBeGreaterThan(0);
      const b = await c.bill.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-bill-${ts}`,
          billNumber: `PRIV-BILL-${ts}`,
          patientId: pat.id,
          admissionId: adm.id,
          subtotalPaise: 100_000,
          discountPaise: 0,
          taxRateBps: 0,
          taxPaise: 0,
          grandTotalPaise: 100_000,
          amountPaidPaise: 0,
          balancePaise: 100_000,
          paymentStatus: "UNPAID",
          items: {
            create: [
              {
                organizationId: DEFAULT_ORG_ID,
                facilityId: DEFAULT_FACILITY_ID,
                category: "ROOM_BED",
                description: "Bed day",
                quantity: 1,
                unitPricePaise: 100_000,
                totalPaise: 100_000,
              },
              {
                organizationId: DEFAULT_ORG_ID,
                facilityId: DEFAULT_FACILITY_ID,
                category: "PROCEDURE",
                description: "Removable test item",
                quantity: 1,
                unitPricePaise: 10_000,
                totalPaise: 10_000,
              },
            ],
          },
        },
        include: { items: true },
      });
      const tempItem = b.items.find((i) => i.description === "Removable test item")!;
      await c.billItem.update({
        where: { id: tempItem.id },
        data: { description: "Edited before deletion" },
      });
      await c.billItem.delete({ where: { id: tempItem.id } });
      return { admission: adm, bill: b };
    });
    cleanupAdmissionIds.push(admission.id);
    cleanupBillIds.push(bill.id);

    // 6. Append-only Payment + Bill FOR UPDATE + Discharge + AuditLog INSERT
    const idemKey = `priv_pay_${ts}`;
    const reqHash = computePaymentRequestHash({
      billId: bill.id,
      amountPaise: 100_000,
      mode: "UPI",
      reference: "PRIV-UPI-1",
    });

    const discharge = await execAsApp(async (c) => {
      await c.$queryRaw`SELECT "id" FROM "Bill" WHERE "id" = ${bill.id} FOR UPDATE`;
      await c.payment.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          billId: bill.id,
          amountPaise: 100_000,
          mode: "UPI",
          reference: "PRIV-UPI-1",
          idempotencyKey: idemKey,
          requestHash: reqHash,
          recordedById: rec.id,
        },
      });
      await c.bill.update({
        where: { id: bill.id },
        data: {
          amountPaidPaise: 100_000,
          balancePaise: 0,
          paymentStatus: "PAID",
        },
      });
      const dis = await c.discharge.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-dis-${ts}`,
          admissionId: admission.id,
          dischargedById: rec.id,
          diagnosis: "Cleared",
          summary: "Clean least-privilege workflow",
          advice: "None",
        },
      });
      await c.admission.update({
        where: { id: admission.id },
        data: { status: "DISCHARGED" },
      });
      await c.bed.update({ where: { id: bed.id }, data: { status: "AVAILABLE" } });
      const aud = await c.auditLog.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          id: `priv-aud-${ts}`,
          actorUserId: rec.id,
          action: "PRIVILEGE_WORKFLOW_OK",
          entityType: "Bill",
          entityId: bill.id,
          details: { source: "privilege-separation-pg-test" },
        },
      });
      cleanupAuditIds.push(aud.id);
      return dis;
    });
    cleanupDischargeIds.push(discharge.id);

    // 7. PgBouncer pooled connection compatibility check under hims_app + RLS
    if (usingDedicatedRoleConnections) {
      const reads = await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          appPrisma.$transaction(async (tx) => {
            await tx.$queryRaw`
              SELECT
                set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
                set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
            `;
            return tx.patient.findFirst({
              where: { uhid: idx % 2 === 0 ? pat.uhid : undefined },
              select: { id: true, uhid: true },
            });
          })
        )
      );
      expect(reads).toHaveLength(12);
    }

    // 8. Migration operator (`ownerPrisma`) retains _prisma_migrations visibility & sequence rewind protection holds for hims_app/audit_reader
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`SELECT setval('"uhid_2026_seq"', 1, false)`),
      "app"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`SELECT public.next_uhid_seq(2026)`),
      "reader"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`SELECT nextval('"uhid_2026_seq"')`),
      "reader"
    );
    const readerExportCount = await execAsAuditReader((c) =>
      c.$queryRaw<Array<{ total: number }>>`SELECT count(*)::int AS total FROM "AuditExport"`
    );
    expect(readerExportCount[0]?.total).toBeGreaterThanOrEqual(0);
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`DELETE FROM "AuditExport" WHERE 1 = 0`),
      "reader"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`DELETE FROM "AuditExport" WHERE 1 = 0`),
      "app"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`UPDATE "AuditExport" SET "status" = 'VOID' WHERE 1 = 0`),
      "app"
    );
    const migrationRows = await ownerPrisma.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    expect(migrationRows[0]?.count).toBeGreaterThanOrEqual(9);
  });

  it("AuditExport is append-only for the runtime role", async () => {
    expect(await hasTablePrivilege("hims_app", "AuditExport", "INSERT")).toBe(true);
    expect(await hasTablePrivilege("hims_app", "AuditExport", "UPDATE")).toBe(false);
    expect(await hasTablePrivilege("hims_app", "AuditExport", "DELETE")).toBe(false);
    expect(await hasTablePrivilege("hims_audit_reader", "AuditExport", "SELECT")).toBe(true);
    expect(await hasTablePrivilege("hims_audit_reader", "AuditExport", "UPDATE")).toBe(false);
    expect(await hasTablePrivilege("hims_audit_reader", "AuditExport", "DELETE")).toBe(false);
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`UPDATE "AuditExport" SET "lastRecordHash" = 'tamper' WHERE 1 = 0`),
      "app"
    );
    await expectSqlDenied(
      (c) => c.$executeRawUnsafe(`DELETE FROM "AuditExport" WHERE 1 = 0`),
      "app"
    );
  });
});
