/**
 * Restores the HIMSS Portal PostgreSQL database to the clean synthetic demo baseline.
 * Deletes records in strict foreign-key order inside a transaction, then re-runs seedDemoDatabase().
 *
 * Usage: npm run db:reset-demo
 */
import { PrismaClient } from "@prisma/client";
import { seedDemoDatabase } from "../prisma/seed-data";

const prisma = new PrismaClient();

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to reset the demo database.");
  }

  console.log("Resetting HIMSS Portal database to clean synthetic baseline...");

  await prisma.$transaction(
    async (tx) => {
      await tx.auditLog.deleteMany();
      await tx.discharge.deleteMany();
      await tx.payment.deleteMany();
      await tx.billItem.deleteMany();
      await tx.bill.deleteMany();
      await tx.admission.deleteMany();
      await tx.prescriptionItem.deleteMany();
      await tx.consultation.deleteMany();
      await tx.appointment.deleteMany();
      await tx.bed.deleteMany();
      await tx.ward.deleteMany();
      await tx.patient.deleteMany();
      await tx.doctor.deleteMany();
      await tx.user.deleteMany();
      await tx.uhidCounter.deleteMany();
      await tx.billCounter.deleteMany();
    },
    { maxWait: 10000, timeout: 30000 }
  );

  await seedDemoDatabase(prisma);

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
