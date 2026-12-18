import type { Prisma, PrismaClient } from "../src/generated/prisma/client";
import bcrypt from "bcryptjs";
import { getIstDateKey, getIstYear, istDateTimeToIso } from "../src/lib/ist";

/**
 * Populates the database with an idempotent baseline of synthetic demo records.
 * Used both by `prisma/seed.ts` and `scripts/reset-demo.ts`.
 */
export async function seedDemoDatabase(
  prisma: PrismaClient | Prisma.TransactionClient
): Promise<void> {
  console.log("Seeding HIMSS Portal synthetic demo data...");

  const [adminPasswordHash, receptionPasswordHash, doctorPasswordHash] =
    await Promise.all([
      bcrypt.hash("Admin@1234", 10),
      bcrypt.hash("Reception@1234", 10),
      bcrypt.hash("Doctor@1234", 10),
    ]);

  const adminUser = await prisma.user.upsert({
    where: { email: "admin@hims.demo" },
    update: {},
    create: {
      name: "System Administrator",
      email: "admin@hims.demo",
      passwordHash: adminPasswordHash,
      role: "ADMIN",
      active: true,
    },
  });

  const receptionUser = await prisma.user.upsert({
    where: { email: "reception@hims.demo" },
    update: {},
    create: {
      name: "Priya Nair (Front Desk)",
      email: "reception@hims.demo",
      passwordHash: receptionPasswordHash,
      role: "RECEPTION",
      active: true,
    },
  });

  const doctorUser = await prisma.user.upsert({
    where: { email: "dr.sharma@hims.demo" },
    update: {},
    create: {
      name: "Dr. Aarav Sharma",
      email: "dr.sharma@hims.demo",
      passwordHash: doctorPasswordHash,
      role: "DOCTOR",
      active: true,
    },
  });

  const doctor2User = await prisma.user.upsert({
    where: { email: "dr.iyer@hims.demo" },
    update: {},
    create: {
      name: "Dr. Meera Iyer",
      email: "dr.iyer@hims.demo",
      passwordHash: doctorPasswordHash,
      role: "DOCTOR",
      active: true,
    },
  });

  const drSharma = await prisma.doctor.upsert({
    where: { userId: doctorUser.id },
    update: {},
    create: {
      userId: doctorUser.id,
      name: "Dr. Aarav Sharma",
      department: "General Medicine",
      speciality: "Internal Medicine",
      phone: "+91-98100-11001",
      email: "dr.sharma@hims.demo",
      availability: "Mon-Sat 09:00-17:00",
      consultationFeePaise: 50000,
      active: true,
    },
  });

  const existingDoctors = await prisma.doctor.count();
  if (existingDoctors < 4) {
    const extraDoctors = [
      {
        name: "Dr. Meera Iyer",
        department: "Cardiology",
        speciality: "Interventional Cardiology",
        phone: "+91-98100-11002",
        email: "dr.iyer@hims.demo",
        availability: "Mon-Fri 10:00-16:00",
        consultationFeePaise: 80000,
      },
      {
        name: "Dr. Rohan Kulkarni",
        department: "Orthopedics",
        speciality: "Joint & Trauma Care",
        phone: "+91-98100-11003",
        email: "dr.kulkarni@hims.demo",
        availability: "Tue-Sat 11:00-18:00",
        consultationFeePaise: 70000,
      },
      {
        name: "Dr. Ananya Sen",
        department: "Pediatrics",
        speciality: "Child Health",
        phone: "+91-98100-11004",
        email: "dr.sen@hims.demo",
        availability: "Mon-Sat 09:30-15:30",
        consultationFeePaise: 60000,
      },
    ];

    for (const doc of extraDoctors) {
      const found = await prisma.doctor.findFirst({ where: { email: doc.email } });
      if (!found) {
        await prisma.doctor.create({ data: { ...doc, active: true } });
      }
    }
  }

  const drIyer = await prisma.doctor.findFirst({
    where: { email: "dr.iyer@hims.demo" },
  });
  if (drIyer && !drIyer.userId) {
    await prisma.doctor.update({
      where: { id: drIyer.id },
      data: { userId: doctor2User.id },
    });
  }

  const generalWard = await prisma.ward.upsert({
    where: { name: "General Ward A" },
    update: {},
    create: {
      name: "General Ward A",
      type: "GENERAL",
      description: "Multi-bed inpatient general care ward",
      dailyRatePaise: 150000,
    },
  });

  const semiPrivateWard = await prisma.ward.upsert({
    where: { name: "Semi-Private Ward B" },
    update: {},
    create: {
      name: "Semi-Private Ward B",
      type: "SEMI_PRIVATE",
      description: "Twin-sharing inpatient rooms",
      dailyRatePaise: 300000,
    },
  });

  const icuWard = await prisma.ward.upsert({
    where: { name: "Intensive Care Unit (ICU)" },
    update: {},
    create: {
      name: "Intensive Care Unit (ICU)",
      type: "ICU",
      description: "Critical care monitored beds",
      dailyRatePaise: 650000,
    },
  });

  const seedBeds = [
    {
      wardId: generalWard.id,
      roomNumber: "101",
      bedNumber: "GW-101",
      type: "GENERAL" as const,
      status: "AVAILABLE" as const,
      dailyRatePaise: 150000,
    },
    {
      wardId: generalWard.id,
      roomNumber: "101",
      bedNumber: "GW-102",
      type: "GENERAL" as const,
      status: "AVAILABLE" as const,
      dailyRatePaise: 150000,
    },
    {
      wardId: generalWard.id,
      roomNumber: "102",
      bedNumber: "GW-103",
      type: "GENERAL" as const,
      status: "OCCUPIED" as const,
      dailyRatePaise: 150000,
    },
    {
      wardId: generalWard.id,
      roomNumber: "102",
      bedNumber: "GW-104",
      type: "GENERAL" as const,
      status: "CLEANING" as const,
      dailyRatePaise: 150000,
    },
    {
      wardId: semiPrivateWard.id,
      roomNumber: "201",
      bedNumber: "SP-201",
      type: "SEMI_PRIVATE" as const,
      status: "AVAILABLE" as const,
      dailyRatePaise: 300000,
    },
    {
      wardId: semiPrivateWard.id,
      roomNumber: "201",
      bedNumber: "SP-202",
      type: "SEMI_PRIVATE" as const,
      status: "AVAILABLE" as const,
      dailyRatePaise: 300000,
    },
    {
      wardId: semiPrivateWard.id,
      roomNumber: "202",
      bedNumber: "SP-203",
      type: "SEMI_PRIVATE" as const,
      status: "MAINTENANCE" as const,
      dailyRatePaise: 300000,
    },
    {
      wardId: icuWard.id,
      roomNumber: "301",
      bedNumber: "ICU-01",
      type: "ICU" as const,
      status: "AVAILABLE" as const,
      dailyRatePaise: 650000,
    },
    {
      wardId: icuWard.id,
      roomNumber: "301",
      bedNumber: "ICU-02",
      type: "ICU" as const,
      status: "AVAILABLE" as const,
      dailyRatePaise: 650000,
    },
    {
      wardId: icuWard.id,
      roomNumber: "302",
      bedNumber: "ICU-03",
      type: "ICU" as const,
      status: "AVAILABLE" as const,
      dailyRatePaise: 650000,
    },
  ];

  for (const b of seedBeds) {
    await prisma.bed.upsert({
      where: { wardId_bedNumber: { wardId: b.wardId, bedNumber: b.bedNumber } },
      update: {},
      create: b,
    });
  }

  const currentYear = getIstYear();
  const existingPatients = await prisma.patient.count();
  if (existingPatients === 0) {
    await prisma.uhidCounter.upsert({
      where: { year: currentYear },
      update: { lastNumber: 4 },
      create: { year: currentYear, lastNumber: 4 },
    });
    await prisma.billCounter.upsert({
      where: { year: currentYear },
      update: { lastNumber: 1 },
      create: { year: currentYear, lastNumber: 1 },
    });
    await prisma.$executeRaw`SELECT setval('"uhid_seq"', 4, true)`;
    await prisma.$executeRaw`SELECT setval('"bill_seq"', 1, true)`;

    const p1 = await prisma.patient.create({
      data: {
        uhid: `HIMS-${currentYear}-00001`,
        fullName: "Vikramaditya Rao",
        ageYears: 45,
        gender: "MALE",
        phone: "+91-90000-00001",
        address: "12 MG Road, Indiranagar, Bengaluru",
        emergencyContactName: "Kavita Rao",
        emergencyContactPhone: "+91-90000-00011",
      },
    });

    const p2 = await prisma.patient.create({
      data: {
        uhid: `HIMS-${currentYear}-00002`,
        fullName: "Sneha Deshmukh",
        ageYears: 32,
        gender: "FEMALE",
        phone: "+91-90000-00002",
        address: "44 Koregaon Park, Pune",
        emergencyContactName: "Aditya Deshmukh",
        emergencyContactPhone: "+91-90000-00012",
      },
    });

    const p3 = await prisma.patient.create({
      data: {
        uhid: `HIMS-${currentYear}-00003`,
        fullName: "Arjun Malhotra",
        ageYears: 58,
        gender: "MALE",
        phone: "+91-90000-00003",
        address: "78 Sector 18, Noida",
        emergencyContactName: "Neha Malhotra",
        emergencyContactPhone: "+91-90000-00013",
      },
    });

    await prisma.patient.create({
      data: {
        uhid: `HIMS-${currentYear}-00004`,
        fullName: "Lakshmi Narayanan",
        ageYears: 27,
        gender: "FEMALE",
        phone: "+91-90000-00004",
        address: "9 Adyar Main Road, Chennai",
        emergencyContactName: "Suresh Narayanan",
        emergencyContactPhone: "+91-90000-00014",
      },
    });

    const todayIst = getIstDateKey();
    const slot1 = new Date(istDateTimeToIso(todayIst, "10:30"));
    const slot2 = new Date(istDateTimeToIso(todayIst, "11:30"));

    await prisma.appointment.create({
      data: {
        patientId: p2.id,
        doctorId: drSharma.id,
        department: drSharma.department,
        scheduledAt: slot1,
        reason: "Persistent fever and fatigue follow-up",
        status: "CONFIRMED",
        createdById: receptionUser.id,
      },
    });

    await prisma.appointment.create({
      data: {
        patientId: p3.id,
        doctorId: drSharma.id,
        department: drSharma.department,
        scheduledAt: slot2,
        reason: "Routine blood pressure checkup",
        status: "BOOKED",
        createdById: receptionUser.id,
      },
    });

    const occupiedBed = await prisma.bed.findFirst({
      where: { bedNumber: "GW-103" },
    });

    if (occupiedBed) {
      const admission = await prisma.admission.create({
        data: {
          patientId: p1.id,
          attendingDoctorId: drSharma.id,
          bedId: occupiedBed.id,
          department: drSharma.department,
          admissionAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
          reason: "Observation for viral pyrexia and dehydration",
          status: "ADMITTED",
          createdById: receptionUser.id,
        },
      });

      const bill = await prisma.bill.create({
        data: {
          billNumber: `BILL-${currentYear}-00001`,
          patientId: p1.id,
          admissionId: admission.id,
          subtotalPaise: 250000,
          discountPaise: 0,
          taxRateBps: 0,
          taxPaise: 0,
          grandTotalPaise: 250000,
          amountPaidPaise: 100000,
          balancePaise: 150000,
          paymentStatus: "PARTIALLY_PAID",
          items: {
            create: [
              {
                category: "ROOM_BED",
                description: "General Ward A - GW-103 (1 day)",
                quantity: 1,
                unitPricePaise: 150000,
                totalPaise: 150000,
              },
              {
                category: "CONSULTATION",
                description: "Attending Physician Visit",
                quantity: 1,
                unitPricePaise: 50000,
                totalPaise: 50000,
              },
              {
                category: "LABORATORY",
                description: "CBC & Fever Panel (Synthetic Demo)",
                quantity: 1,
                unitPricePaise: 50000,
                totalPaise: 50000,
              },
            ],
          },
        },
      });

      await prisma.payment.create({
        data: {
          billId: bill.id,
          amountPaise: 100000,
          mode: "UPI",
          reference: "DEMO-UPI-1001",
          recordedById: adminUser.id,
        },
      });
    }
  }

  console.log("Seed completed successfully.");
}
