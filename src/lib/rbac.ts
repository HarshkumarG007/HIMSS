import type { UserRole } from "@prisma/client";
import { forbidden, unauthorized } from "./errors";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  doctorId?: string | null;
}

export function assertAuthenticated(
  user: AuthenticatedUser | null | undefined
): AuthenticatedUser {
  if (!user || !user.active) {
    throw unauthorized("Authentication required");
  }
  return user;
}

export function assertRole(
  user: AuthenticatedUser | null | undefined,
  allowedRoles: readonly UserRole[]
): AuthenticatedUser {
  const authed = assertAuthenticated(user);
  if (!allowedRoles.includes(authed.role)) {
    throw forbidden(
      `Role ${authed.role} is not authorized to perform this action`
    );
  }
  return authed;
}
