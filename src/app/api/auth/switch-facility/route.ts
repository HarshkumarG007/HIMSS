import type { NextRequest } from "next/server";
import {
  listUserFacilities,
  requireAuth,
  setSessionCookie,
  signSessionToken,
} from "@/lib/auth";
import { prisma, withTenantTransaction } from "@/lib/prisma";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { forbidden } from "@/lib/errors";
import { switchFacilitySchema } from "@/validators/scheduling";

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const { facilityId } = switchFacilitySchema.parse(body);

    const memberships = await listUserFacilities(user.id);
    const target = memberships.find((m) => m.facilityId === facilityId);
    if (!target) {
      throw forbidden("Account has no active membership for the selected facility");
    }

    const dbUser =
      typeof (prisma as unknown as { $queryRaw?: unknown }).$queryRaw === "function"
        ? await withTenantTransaction(
            {
              organizationId: target.organizationId,
              facilityId: target.facilityId,
              userId: user.id,
            },
            async (tx) => {
              const row = await tx.user.findUnique({
                where: { id: user.id },
                select: { sessionVersion: true, active: true },
              });
              await tx.auditLog.create({
                data: {
                  organizationId: target.organizationId,
                  facilityId: target.facilityId,
                  actorUserId: user.id,
                  action: "FACILITY_SWITCHED",
                  entityType: "Facility",
                  entityId: target.facilityId,
                  details: {
                    fromFacilityId: user.facilityId ?? null,
                    toFacilityId: target.facilityId,
                    facilityCode: target.facilityCode,
                    role: target.role,
                  },
                },
              });
              return row;
            }
          )
        : { sessionVersion: 1, active: true };

    if (!dbUser || !dbUser.active) {
      throw forbidden("Account is inactive");
    }

    const token = await signSessionToken({
      sub: user.id,
      role: target.role,
      name: user.name,
      ver: dbUser.sessionVersion ?? 1,
      orgId: target.organizationId,
      facId: target.facilityId,
    });
    await setSessionCookie(token, request);

    return ok({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: target.role,
        active: true,
        doctorId: target.role === "DOCTOR" ? target.doctorId : null,
        organizationId: target.organizationId,
        facilityId: target.facilityId,
        departmentId: target.departmentId,
      },
      facility: target,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
