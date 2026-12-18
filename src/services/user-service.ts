import { Prisma, type UserRole } from "@/generated/prisma/client";
import { prisma, withTransaction } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { lockActiveAdminsForUpdate } from "@/lib/db-locks";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { normalizePagination } from "@/validators/common";

export async function listUsers(
  actor: AuthenticatedUser,
  params?: { page?: number; limit?: number }
) {
  assertPermission(actor, "users:manage");
  const { limit, skip } = normalizePagination(params, 100);
  return prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      active: true,
      createdAt: true,
      updatedAt: true,
      doctorProfile: {
        select: { id: true, department: true, speciality: true },
      },
    },
    take: limit,
    skip,
    orderBy: { createdAt: "desc" },
  });
}

export async function createUser(
  input: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    active?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "users:manage");
  const actorUserId = verifiedActor.id;

  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) {
    throw conflict("A user with this email already exists", "EMAIL_EXISTS");
  }

  const passwordHash = await hashPassword(input.password);

  return withTransaction(async (tx) => {
    let user;
    try {
      user = await tx.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash,
          role: input.role,
          active: input.active ?? true,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          createdAt: true,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw conflict("A user with this email already exists", "EMAIL_EXISTS");
      }
      throw error;
    }

    await tx.auditLog.create({
      data: {
        actorUserId,
        action: "USER_CREATED",
        entityType: "User",
        entityId: user.id,
        details: { email: user.email, role: user.role, active: user.active },
      },
    });

    return user;
  });
}

export async function updateUser(
  id: string,
  input: {
    name?: string;
    role?: UserRole;
    active?: boolean;
    password?: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "users:manage");
  const actorUserId = verifiedActor.id;

  if (id === actorUserId && input.active === false) {
    throw unprocessable("You cannot deactivate your own active account");
  }
  if (id === actorUserId && input.role && input.role !== "ADMIN") {
    throw unprocessable("You cannot remove your own Admin role");
  }

  const passwordHash = input.password
    ? await hashPassword(input.password)
    : undefined;

  return withTransaction(async (tx) => {
    let existing = await tx.user.findUnique({
      where: { id },
      select: { id: true, role: true, active: true, email: true },
    });
    if (!existing) {
      throw notFound("User not found");
    }

    const intendsAdminRemoval =
      existing.role === "ADMIN" &&
      existing.active &&
      (input.active === false ||
        (input.role !== undefined && input.role !== "ADMIN"));

    if (intendsAdminRemoval) {
      await lockActiveAdminsForUpdate(tx);
      const refreshed = await tx.user.findUnique({
        where: { id },
        select: { id: true, role: true, active: true, email: true },
      });
      if (!refreshed) {
        throw notFound("User not found");
      }
      existing = refreshed;

      if (
        existing.role === "ADMIN" &&
        existing.active &&
        (input.active === false ||
          (input.role !== undefined && input.role !== "ADMIN"))
      ) {
        const activeAdmins = await tx.user.count({
          where: { role: "ADMIN", active: true },
        });
        if (activeAdmins <= 1) {
          throw unprocessable(
            "At least one active Admin must remain enabled",
            "CANNOT_REMOVE_LAST_ADMIN"
          );
        }
      }
    }

    const shouldRevokeSessions =
      input.password !== undefined ||
      input.active === false ||
      (input.role !== undefined && input.role !== existing.role);

    const updated = await tx.user.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
        ...(passwordHash !== undefined ? { passwordHash } : {}),
        ...(shouldRevokeSessions ? { sessionVersion: { increment: 1 } } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        active: true,
        updatedAt: true,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId,
        action:
          input.active !== undefined && input.active !== existing.active
            ? "USER_STATUS_CHANGED"
            : "USER_UPDATED",
        entityType: "User",
        entityId: updated.id,
        details: {
          email: existing.email,
          previousRole: existing.role,
          newRole: updated.role,
          previousActive: existing.active,
          newActive: updated.active,
        },
      },
    });

    return updated;
  });
}
