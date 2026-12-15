import { PrismaClient } from "@prisma/client";
import { seedDemoDatabase } from "./seed-data";

const prisma = new PrismaClient();

seedDemoDatabase(prisma)
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
