import { prisma } from "@/lib/prisma";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";

export async function listDoctors(
  params: {
    department?: string;
    active?: boolean;
  },
  actor: AuthenticatedUser
) {
  assertPermission(actor, "doctors:read");
  return prisma.doctor.findMany({
    where: {
      ...(params?.department
        ? { department: { contains: params.department, mode: "insensitive" } }
        : {}),
      ...(params?.active !== undefined ? { active: params.active } : {}),
    },
    include: {
      user: { select: { id: true, email: true, role: true, active: true } },
    },
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });
}

export async function createDoctor(
  input: {
    userId?: string | null;
    name: string;
    department: string;
    speciality: string;
    phone: string;
    email: string;
    availability: string;
    consultationFeePaise: number;
    active?: boolean;
  },
  actor: AuthenticatedUser
) {
  assertPermission(actor, "doctors:manage");
  if (input.userId) {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      include: { doctorProfile: { select: { id: true } } },
    });
    if (!user) {
      throw notFound("Linked user account not found");
    }
    if (user.role !== "DOCTOR") {
      throw unprocessable("Linked user account must have the DOCTOR role");
    }
    if (user.doctorProfile) {
      throw conflict("This user account is already linked to a doctor profile");
    }
  }

  return prisma.doctor.create({
    data: {
      userId: input.userId || null,
      name: input.name,
      department: input.department,
      speciality: input.speciality,
      phone: input.phone,
      email: input.email,
      availability: input.availability,
      consultationFeePaise: input.consultationFeePaise,
      active: input.active ?? true,
    },
  });
}

export async function updateDoctor(
  id: string,
  input: Partial<{
    userId: string | null;
    name: string;
    department: string;
    speciality: string;
    phone: string;
    email: string;
    availability: string;
    consultationFeePaise: number;
    active: boolean;
  }>,
  actor: AuthenticatedUser
) {
  assertPermission(actor, "doctors:manage");
  const existing = await prisma.doctor.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) {
    throw notFound("Doctor profile not found");
  }

  if (input.userId) {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      include: { doctorProfile: { select: { id: true } } },
    });
    if (!user) {
      throw notFound("Linked user account not found");
    }
    if (user.role !== "DOCTOR") {
      throw unprocessable("Linked user account must have the DOCTOR role");
    }
    if (user.doctorProfile && user.doctorProfile.id !== id) {
      throw conflict("This user account is already linked to another doctor");
    }
  }

  return prisma.doctor.update({
    where: { id },
    data: {
      ...(input.userId !== undefined ? { userId: input.userId || null } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.department !== undefined ? { department: input.department } : {}),
      ...(input.speciality !== undefined ? { speciality: input.speciality } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.availability !== undefined ? { availability: input.availability } : {}),
      ...(input.consultationFeePaise !== undefined
        ? { consultationFeePaise: input.consultationFeePaise }
        : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
}
