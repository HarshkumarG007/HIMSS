import { prisma, withTransaction } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import type { UserRole } from "@prisma/client";

export async function listUsers() {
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
  actorUserId: string
) {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) {
    throw conflict("A user with this email already exists", "EMAIL_EXISTS");
  }

  const passwordHash = await hashPassword(input.password);

  return withTransaction(async (tx) => {
    const user = await tx.user.create({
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
  actorUserId: string
) {
  const existing = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, active: true, email: true },
  });
  if (!existing) {
    throw notFound("User not found");
  }

  if (id === actorUserId && input.active === false) {
    throw unprocessable("You cannot deactivate your own active account");
  }
  if (id === actorUserId && input.role && input.role !== "ADMIN") {
    throw unprocessable("You cannot remove your own Admin role");
  }

  const passwordHash = input.password
    ? await hashPassword(input.password)
    : undefined;

  const shouldRevokeSessions =
    input.password !== undefined ||
    input.active === false ||
    (input.role !== undefined && input.role !== existing.role);

  return withTransaction(async (tx) => {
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
