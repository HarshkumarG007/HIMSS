import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";

export async function listDoctors(
  params: {
    department?: string;
    active?: boolean;
    page?: number;
    limit?: number;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "doctors:read");
  const tenant = requireTenantContext(verifiedActor);
  const { limit, skip } = normalizePagination(params, 100);
  const where = {
    ...(params?.department
      ? { department: { contains: params.department, mode: "insensitive" as const } }
      : {}),
    ...(params?.active !== undefined ? { active: params.active } : {}),
  };

  return withTenantRead(tenant, async (tx) => {
    if (verifiedActor.role === "ADMIN") {
      return tx.doctor.findMany({
        where,
        include: {
          user: { select: { id: true, email: true, role: true, active: true } },
        },
        take: limit,
        skip,
        orderBy: [{ active: "desc" }, { name: "asc" }],
      });
    }

    return tx.doctor.findMany({
      where,
      select: {
        id: true,
        name: true,
        department: true,
        speciality: true,
        availability: true,
        consultationFeePaise: true,
        active: true,
      },
      take: limit,
      skip,
      orderBy: [{ active: "desc" }, { name: "asc" }],
    });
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
  const verifiedActor = assertPermission(actor, "doctors:manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    if (input.userId) {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        include: {
          doctorProfiles: {
            where: { facilityId: tenant.facilityId },
            select: { id: true },
            take: 1,
          },
        },
      });
      if (!user) {
        throw notFound("Linked user account not found");
      }
      if (user.role !== "DOCTOR") {
        throw unprocessable("Linked user account must have the DOCTOR role");
      }
      if (user.doctorProfiles.length > 0) {
        throw conflict("This user account is already linked to a doctor profile in this facility");
      }
    }

    return tx.doctor.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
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
  const verifiedActor = assertPermission(actor, "doctors:manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.doctor.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw notFound("Doctor profile not found");
    }

    if (input.userId) {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        include: {
          doctorProfiles: {
            where: { facilityId: tenant.facilityId },
            select: { id: true },
            take: 1,
          },
        },
      });
      if (!user) {
        throw notFound("Linked user account not found");
      }
      if (user.role !== "DOCTOR") {
        throw unprocessable("Linked user account must have the DOCTOR role");
      }
      const linked = user.doctorProfiles[0];
      if (linked && linked.id !== id) {
        throw conflict("This user account is already linked to another doctor in this facility");
      }
    }

    return tx.doctor.update({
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
  });
}
