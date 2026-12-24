import { randomUUID } from "node:crypto";
import { Prisma, type UserRole } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { lockActiveAdminsForUpdate, lockActiveFacilityAdminsForUpdate } from "@/lib/db-locks";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";

export async function listUsers(
  actor: AuthenticatedUser,
  params?: { page?: number; limit?: number }
) {
  const verifiedActor = assertPermission(actor, "users:manage");
  const tenant = requireTenantContext(verifiedActor);
  const { limit, skip } = normalizePagination(params, 100);
  return withTenantRead(tenant, (tx) =>
    tx.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        active: true,
        createdAt: true,
        updatedAt: true,
        doctorProfiles: {
          where: { facilityId: tenant.facilityId },
          select: { id: true, department: true, speciality: true },
          take: 1,
        },
      },
      take: limit,
      skip,
      orderBy: { createdAt: "desc" },
    })
  );
}

export async function createUser(
  input: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    departmentId?: string;
    active?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "users:manage");
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  const active = input.active ?? true;
  const passwordHash = await hashPassword(input.password);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    if (existing) {
      throw conflict("A user with this email already exists", "EMAIL_EXISTS");
    }

    let user: {
      id: string;
      name: string;
      email: string;
      role: UserRole;
      active: boolean;
      createdAt: Date;
    };

    try {
      if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
        const userId = `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
        const membershipId = `fm_${userId}`;
        const rows = await tx.$queryRaw<
          Array<{
            id: string;
            name: string;
            email: string;
            role: UserRole;
            active: boolean;
            createdAt: Date;
          }>
        >`
          SELECT id, name, email, role, active, "createdAt"
          FROM public.create_user_with_membership(
            ${userId},
            ${membershipId},
            ${input.name},
            ${input.email},
            ${passwordHash},
            ${input.role}::"UserRole",
            ${active},
            ${input.departmentId ?? null}
          )
        `;
        user = rows[0];
      } else {
        user = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            passwordHash,
            role: input.role,
            active,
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
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002") ||
        msg.includes("User_email_key") ||
        msg.includes("duplicate key")
      ) {
        throw conflict("A user with this email already exists", "EMAIL_EXISTS");
      }
      throw error;
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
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
  const tenant = requireTenantContext(verifiedActor);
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

  return withTenantTransaction(tenant, async (tx) => {
    let existing = await tx.user.findUnique({
      where: { id },
      select: { id: true, name: true, role: true, active: true, email: true },
    });
    if (!existing) {
      throw notFound("User not found");
    }

    const canQueryMembership =
      typeof (tx as { facilityMembership?: { findFirst?: unknown; count?: unknown; updateMany?: unknown } }).facilityMembership?.findFirst === "function";
    let targetFm = canQueryMembership
      ? await tx.facilityMembership.findFirst({
          where: {
            userId: id,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
          },
          select: { role: true, active: true },
        })
      : null;

    if (canQueryMembership && !targetFm) {
      throw notFound("User not found");
    }

    let effectiveRole = targetFm?.role ?? existing.role;
    let effectiveActive = targetFm?.active ?? existing.active;

    const wantsAdminRemoval =
      input.active === false ||
      (input.role !== undefined && input.role !== "ADMIN");
    const intendsAdminRemoval =
      ((existing.role === "ADMIN" && existing.active) ||
        (effectiveRole === "ADMIN" && effectiveActive)) &&
      wantsAdminRemoval;

    if (intendsAdminRemoval) {
      await lockActiveAdminsForUpdate(tx);
      if (canQueryMembership) {
        await lockActiveFacilityAdminsForUpdate(tx, tenant);
      }
      const refreshed = await tx.user.findUnique({
        where: { id },
        select: { id: true, name: true, role: true, active: true, email: true },
      });
      if (!refreshed) {
        throw notFound("User not found");
      }
      existing = refreshed;

      if (canQueryMembership) {
        const refreshedFm = await tx.facilityMembership.findFirst({
          where: {
            userId: id,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
          },
          select: { role: true, active: true },
        });
        if (!refreshedFm) {
          throw notFound("User not found");
        }
        targetFm = refreshedFm;
      }
      effectiveRole = targetFm?.role ?? existing.role;
      effectiveActive = targetFm?.active ?? existing.active;

      // Enforce facility-scoped last-Admin floor inside the lock BEFORE calling the SECURITY DEFINER
      // RPC (so a losing concurrent admin-vs-admin race returns 422 CANNOT_REMOVE_LAST_ADMIN rather
      // than 42501 after the caller itself was just demoted/deactivated). Applies to both single-org
      // and multi-org users since neither may leave the active facility with zero active ADMINs.
      if (canQueryMembership && effectiveRole === "ADMIN" && effectiveActive) {
        const fmAdmins = await tx.facilityMembership.count({
          where: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            role: "ADMIN",
            active: true,
            user: { active: true },
          },
        });
        if (fmAdmins <= 1) {
          throw unprocessable(
            "At least one active Admin must remain enabled",
            "CANNOT_REMOVE_LAST_ADMIN"
          );
        }
      } else if (!canQueryMembership && existing.role === "ADMIN" && existing.active) {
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

    // P2-8: Serialize concurrent updates to the same User row BEFORE inspecting
    // user_has_other_facility_membership() so a concurrent facility assignment cannot race.
    if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
    }

    // Phase 17.2 / 17.3-C / Track 3 T3.4: Use narrow SECURITY DEFINER RPC (closes FORCE RLS blind spot)
    // so a Facility A admin cannot reset password or globally overwrite/deactivate a user active in
    // ANY other active facility (same organization OR different organization).
    if (
      input.password !== undefined ||
      input.active !== undefined ||
      input.role !== undefined ||
      input.name !== undefined
    ) {
      let hasOtherFacilityMemberships = false;
      if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
        const rows = await tx.$queryRaw<Array<{ has_other_facility?: boolean }>>`
          SELECT public.user_has_other_facility_membership(${id}) AS has_other_facility
        `;
        hasOtherFacilityMemberships = Boolean(rows[0]?.has_other_facility);
      } else if (
        typeof (tx as { facilityMembership?: { count?: unknown } }).facilityMembership?.count === "function"
      ) {
        const otherFacilityMemberships = await tx.facilityMembership.count({
          where: {
            userId: id,
            active: true,
            facilityId: { not: tenant.facilityId },
          },
        });
        hasOtherFacilityMemberships = otherFacilityMemberships > 0;
      }

      if (hasOtherFacilityMemberships && input.password !== undefined) {
        throw forbidden(
          "Cannot reset password globally for a user belonging to multiple facilities or organizations; use user-initiated password reset"
        );
      }
      if (hasOtherFacilityMemberships) {
        const ignoredGlobalNameChange =
          input.name !== undefined && input.name !== existing.name;
        // Scope role/active changes strictly to this facility's FacilityMembership; never mutate global User row.
        if (input.role !== undefined || input.active !== undefined) {
          await tx.facilityMembership.updateMany({
            where: {
              userId: id,
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
            },
            data: {
              ...(input.role !== undefined ? { role: input.role } : {}),
              ...(input.active !== undefined ? { active: input.active } : {}),
            },
          });
        }
        const nextRole = input.role ?? effectiveRole;
        const nextActive = input.active ?? effectiveActive;
        if (
          (nextActive === false || nextRole !== effectiveRole) &&
          typeof (tx as { $executeRaw?: unknown }).$executeRaw === "function"
        ) {
          await tx.$executeRaw`
            SELECT public.invalidate_user_auth_artifacts(${id}, true, false, true)
          `;
        }
        await tx.auditLog.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            actorUserId,
            action:
              input.active !== undefined && input.active !== effectiveActive
                ? "USER_STATUS_CHANGED"
                : "USER_UPDATED",
            entityType: "User",
            entityId: id,
            details: {
              email: existing.email,
              scopedToFacilityOnly: true,
              ...(ignoredGlobalNameChange ? { ignoredGlobalNameChange: true } : {}),
              previousRole: effectiveRole,
              newRole: nextRole,
              previousActive: effectiveActive,
              active: nextActive,
            },
          },
        });
        return {
          id: existing.id,
          name: existing.name,
          email: existing.email,
          role: nextRole,
          active: nextActive,
          updatedAt: new Date(),
        };
      }
    }

    // E-M06: Single-org global last-Admin floor (evaluated strictly after multi-org early return)
    if (
      canQueryMembership &&
      existing.role === "ADMIN" &&
      existing.active &&
      wantsAdminRemoval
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

    const shouldRevokeSessions =
      input.password !== undefined ||
      input.active === false ||
      (input.role !== undefined &&
        (input.role !== existing.role || input.role !== effectiveRole));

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

    if (
      (input.role !== undefined || input.active !== undefined) &&
      typeof (tx as { facilityMembership?: { updateMany?: unknown } }).facilityMembership?.updateMany === "function"
    ) {
      await tx.facilityMembership.updateMany({
        where: {
          userId: id,
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
        },
        data: {
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
      });
    }

    if (
      shouldRevokeSessions &&
      typeof (tx as { $executeRaw?: unknown }).$executeRaw === "function"
    ) {
      const invalidateResets = input.password !== undefined || input.active === false;
      await tx.$executeRaw`
        SELECT public.invalidate_user_auth_artifacts(${id}, true, ${invalidateResets}, false)
      `;
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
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
          ...(input.password !== undefined ? { passwordChanged: true } : {}),
          ...(input.name !== undefined && input.name !== existing.name ? { nameChanged: true } : {}),
        },
      },
    });

    return updated;
  });
}
