import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

function createOwnerClient(url: string) {
  const adapter = new PrismaPg({ connectionString: url, max: 1 });
  return new PrismaClient({ adapter });
}

async function main() {
  const url =
    process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL || "";
  if (!url) {
    throw new Error("PG_TEST_DATABASE_URL or DATABASE_URL is required");
  }
  const hostname = new URL(url).hostname;
  const confirmHost = (process.env.CONFIRM_DB_HOST || "").trim();
  const allowRemoteTest =
    url.includes("himss_pg_test") ||
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    (confirmHost.length > 0 &&
      confirmHost === hostname &&
      !hostname.includes("ep-dry-paper") &&
      hostname !== "production");
  if (!allowRemoteTest) {
    throw new Error(
      `Refusing to run E2E cleanup against non-test host/db: ${hostname}`
    );
  }

  const prisma = createOwnerClient(url);
  try {
    const patients = await prisma.patient.findMany({
      where: { fullName: { startsWith: "[PW-E2E]" } },
      select: { id: true, uhid: true },
    });
    if (patients.length === 0) {
      console.log("[cleanup-browser-e2e] No [PW-E2E] test records found.");
      return;
    }

    const patientIds = patients.map((p) => p.id);
    const uhids = patients.map((p) => p.uhid);

    await prisma.$transaction(
      async (tx) => {
        const admissions = await tx.admission.findMany({
          where: { patientId: { in: patientIds } },
          select: { id: true, bedId: true },
        });
        const admIds = admissions.map((a) => a.id);
        const bedIds = Array.from(new Set(admissions.map((a) => a.bedId)));

        const bills = await tx.bill.findMany({
          where: { patientId: { in: patientIds } },
          select: { id: true },
        });
        const billIds = bills.map((b) => b.id);

        const appts = await tx.appointment.findMany({
          where: { patientId: { in: patientIds } },
          select: { id: true },
        });
        const apptIds = appts.map((a) => a.id);

        const consults = await tx.consultation.findMany({
          where: { appointmentId: { in: apptIds } },
          select: { id: true },
        });
        const consultIds = consults.map((c) => c.id);

        const discharges = await tx.discharge.findMany({
          where: { admissionId: { in: admIds } },
          select: { id: true },
        });
        const dischargeIds = discharges.map((d) => d.id);

        await tx.payment.deleteMany({ where: { billId: { in: billIds } } });
        await tx.billItem.deleteMany({ where: { billId: { in: billIds } } });
        await tx.bill.deleteMany({ where: { id: { in: billIds } } });
        await tx.discharge.deleteMany({ where: { id: { in: dischargeIds } } });
        await tx.prescriptionItem.deleteMany({ where: { consultationId: { in: consultIds } } });
        await tx.consultation.deleteMany({ where: { id: { in: consultIds } } });
        await tx.admission.deleteMany({ where: { id: { in: admIds } } });
        await tx.appointment.deleteMany({ where: { id: { in: apptIds } } });
        await tx.patient.deleteMany({ where: { id: { in: patientIds } } });

        if (bedIds.length > 0) {
          // Restore any beds released/touched during synthetic E2E runs back to AVAILABLE if no active admission holds them
          await tx.bed.updateMany({
            where: {
              id: { in: bedIds },
              admissions: { none: { status: "ADMITTED" } },
            },
            data: { status: "AVAILABLE" },
          });
        }
      },
      { timeout: 25_000 }
    );

    console.log(
      `[cleanup-browser-e2e] Cleaned ${patients.length} synthetic [PW-E2E] patient flow(s): ${uhids.join(", ")}`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[cleanup-browser-e2e] ERROR:", err);
  process.exit(1);
});
