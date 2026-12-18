/**
 * Read-only duplicate patient identity detection & dry-run audit script (GM-02).
 * Never mutates or auto-merges patient records.
 * Usage: npx tsx scripts/check-patient-duplicates.ts
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import { normalizeCanonicalName, normalizeCanonicalPhone } from "../src/lib/patient-identity";

const prisma = createPgPrismaClient(process.env.DATABASE_URL || "");

async function main() {
  const patients = await prisma.patient.findMany({
    select: {
      id: true,
      uhid: true,
      fullName: true,
      phone: true,
      canonicalName: true,
      canonicalPhone: true,
      createdAt: true,
      _count: {
        select: {
          appointments: true,
          consultations: true,
          admissions: true,
          bills: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const byCanonicalIdentity = new Map<string, typeof patients>();
  const byCanonicalPhone = new Map<string, typeof patients>();

  for (const p of patients) {
    const cName = p.canonicalName || normalizeCanonicalName(p.fullName);
    const cPhone = p.canonicalPhone || normalizeCanonicalPhone(p.phone);
    const idKey = `${cName}|${cPhone}`;
    const list = byCanonicalIdentity.get(idKey) ?? [];
    list.push(p);
    byCanonicalIdentity.set(idKey, list);

    const pList = byCanonicalPhone.get(cPhone) ?? [];
    pList.push(p);
    byCanonicalPhone.set(cPhone, pList);
  }

  const exactDuplicates = [...byCanonicalIdentity.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([key, group]) => ({ key, count: group.length, records: group }));

  const sharedPhoneFamilies = [...byCanonicalPhone.entries()]
    .filter(([, group]) => {
      if (group.length <= 1) return false;
      const distinctNames = new Set(group.map((g) => g.canonicalName || normalizeCanonicalName(g.fullName)));
      return distinctNames.size > 1;
    })
    .map(([phone, group]) => ({ canonicalPhone: phone, distinctPatients: group.length, records: group }));

  console.log(
    JSON.stringify(
      {
        scannedPatients: patients.length,
        exactCanonicalIdentityCollisionGroups: exactDuplicates.length,
        sharedPhoneDistinctNameFamilyGroups: sharedPhoneFamilies.length,
        exactDuplicates,
        sharedPhoneFamilies,
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
