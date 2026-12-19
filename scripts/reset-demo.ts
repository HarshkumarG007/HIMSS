/**
 * Restores the HIMSS Portal PostgreSQL database to the clean synthetic demo baseline.
 * Deletes records in strict foreign-key order inside a transaction, then re-runs seedDemoDatabase().
 *
 * Safety guards:
 * - Requires ALLOW_DEMO_RESET=true
 * - Refuses execution when NODE_ENV=production
 * - For non-local database hosts (e.g. Neon), requires CONFIRM_DB_HOST=<target-hostname>
 *
 * Usage:
 *   ALLOW_DEMO_RESET=true npm run db:reset-demo
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import { seedDemoDatabase } from "../prisma/seed-data";
import { assertSafeDemoReset } from "../src/lib/db-safety";

const prisma = createPgPrismaClient(process.env.DATABASE_URL || "");

async function main() {
  const target = assertSafeDemoReset({
    databaseUrl: process.env.DATABASE_URL,
    allowDemoReset: process.env.ALLOW_DEMO_RESET,
    confirmDbHost: process.env.CONFIRM_DB_HOST,
    nodeEnv: process.env.NODE_ENV,
  });

  console.log(
    `Resetting HIMSS Portal database (${target.hostname}) to clean synthetic baseline...`
  );

  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
      await tx.auditLog.deleteMany();
      await tx.auditExport.deleteMany();
      await tx.loginAttempt.deleteMany();
      await tx.discharge.deleteMany();
      await tx.payment.deleteMany();
      await tx.billItem.deleteMany();
      await tx.bill.deleteMany();
      await tx.admission.deleteMany();
      await tx.notificationDelivery.deleteMany();
      await tx.waitlistEntry.deleteMany();
      await tx.patientMergeLog.deleteMany();
      await tx.consultationAmendment.deleteMany();
      await tx.patientVital.deleteMany();
      await tx.patientAllergy.deleteMany();
      await tx.queueEvent.deleteMany();
      await tx.queueToken.deleteMany();
      await tx.prescriptionItem.deleteMany();
      await tx.consultation.deleteMany();
      await tx.appointment.deleteMany();
      await tx.kioskDevice.deleteMany();
      await tx.bed.deleteMany();
      await tx.ward.deleteMany();
      await tx.queueSession.deleteMany();
      await tx.slotInstance.deleteMany();
      await tx.scheduleException.deleteMany();
      await tx.scheduleTemplate.deleteMany();
      await tx.priorityPolicy.deleteMany();
      await tx.resource.deleteMany();
      await tx.room.deleteMany();
      await tx.patient.deleteMany();
      await tx.doctor.deleteMany();
      await tx.facilityMembership.deleteMany();
      await tx.department.deleteMany();
      await tx.user.deleteMany();
      await tx.facility.deleteMany();
      await tx.organization.deleteMany();
      for (let year = 2026; year <= 2035; year++) {
        await tx.$executeRawUnsafe(
          `SELECT setval('public."uhid_${year}_seq"', 1, false)`
        );
        await tx.$executeRawUnsafe(
          `SELECT setval('public."bill_${year}_seq"', 1, false)`
        );
      }

      await seedDemoDatabase(tx);
    },
    { maxWait: 10000, timeout: 45000 }
  );

  const [users, doctors, wards, beds, patients, appointments, admissions, bills] =
    await Promise.all([
      prisma.user.count(),
      prisma.doctor.count(),
      prisma.ward.count(),
      prisma.bed.count(),
      prisma.patient.count(),
      prisma.appointment.count(),
      prisma.admission.count(),
      prisma.bill.count(),
    ]);

  console.log(
    `DEMO RESET COMPLETE: users=${users}, doctors=${doctors}, wards=${wards}, beds=${beds}, patients=${patients}, appointments=${appointments}, admissions=${admissions}, bills=${bills}`
  );
}

main()
  .catch((err) => {
    console.error("Demo reset failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
