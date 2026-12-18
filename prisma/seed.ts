import { createPgPrismaClient } from "../src/lib/prisma-factory";
import { seedDemoDatabase } from "./seed-data";

const prisma = createPgPrismaClient(
  process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL || ""
);

seedDemoDatabase(prisma)
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
