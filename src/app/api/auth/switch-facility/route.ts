import type { NextRequest } from "next/server";
import {
  listUserFacilities,
  readSessionCookieToken,
  requireAuth,
  setSessionCookie,
  signSessionToken,
  verifySessionToken,
} from "@/lib/auth";
import { prisma, withTenantTransaction } from "@/lib/prisma";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { forbidden, unauthorized } from "@/lib/errors";
import { getUserMfaStatus } from "@/services/mfa-service";
import { switchFacilitySchema } from "@/validators/scheduling";

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const rawCookieToken = readSessionCookieToken(request.cookies);
    const callerPayload = rawCookieToken ? await verifySessionToken(rawCookieToken) : null;
    if (!callerPayload || callerPayload.sub !== user.id) {
      throw unauthorized("Authentication required");
    }
    const callerVer = callerPayload.ver ?? 1;

    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const { facilityId } = switchFacilitySchema.parse(body);

    const memberships = await listUserFacilities(user.id);
    const target = memberships.find((m) => m.facilityId === facilityId);
    if (!target) {
      throw forbidden("Account has no active membership for the selected facility");
    }

    const switchResult =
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
              if (!row || !row.active) {
                throw forbidden("Account is inactive");
              }
              // E3-A.1 / E-L02: Reject stale sessionVersion inside tx so a concurrently revoked
              // token can never mint a refreshed cookie under the bumped version.
              if ((row.sessionVersion ?? 1) !== callerVer) {
                throw unauthorized("Session has been revoked");
              }
              // Re-verify active organization, facility, membership & Doctor profile inside the tx boundary.
              const liveFacility = await tx.facility.findFirst({
                where: {
                  id: target.facilityId,
                  organizationId: target.organizationId,
                  active: true,
                  organization: { active: true },
                },
                select: { id: true },
              });
              if (!liveFacility) {
                throw forbidden("Selected facility or organization is inactive");
              }
              const liveMembership = await tx.facilityMembership.findFirst({
                where: {
                  userId: user.id,
                  organizationId: target.organizationId,
                  facilityId: target.facilityId,
                  active: true,
                },
                select: { role: true, departmentId: true },
              });
              if (!liveMembership) {
                throw forbidden("Account has no active membership for the selected facility");
              }
              const liveDoctor =
                liveMembership.role === "DOCTOR"
                  ? await tx.doctor.findFirst({
                      where: {
                        userId: user.id,
                        organizationId: target.organizationId,
                        facilityId: target.facilityId,
                        active: true,
                      },
                      select: { id: true },
                    })
                  : null;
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
                    role: liveMembership.role,
                  },
                },
              });
              return {
                sessionVersion: row.sessionVersion ?? 1,
                role: liveMembership.role,
                departmentId: liveMembership.departmentId,
                doctorId: liveDoctor?.id ?? null,
              };
            }
          )
        : {
            sessionVersion: callerVer,
            role: target.role,
            departmentId: target.departmentId,
            doctorId: target.role === "DOCTOR" ? target.doctorId : null,
          };

    // Track 3 Security Fix (P1-1): Re-evaluate MFA policy for the target facility role before
    // minting a new session JWT so a multi-facility user cannot log in as a non-ADMIN in Facility B
    // and switch into an MFA-mandatory or MFA-protected ADMIN role in Facility A without MFA.
    const mfaStatus = await getUserMfaStatus(user.id, switchResult.role);
    if (mfaStatus.mfaEnabled && callerPayload.mfa !== true) {
      throw forbidden("Two-factor authentication is required for this facility. Sign out and sign in with MFA.");
    }
    if (mfaStatus.overdue) {
      throw forbidden("Administrator MFA enrollment is required before accessing this facility. Enroll in Security Settings or sign in again.");
    }

    const token = await signSessionToken({
      sub: user.id,
      role: switchResult.role,
      name: user.name,
      ver: switchResult.sessionVersion,
      orgId: target.organizationId,
      facId: target.facilityId,
      ...(callerPayload.mfa === true ? { mfa: true } : {}),
    });
    await setSessionCookie(token, request);

    return ok({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: switchResult.role,
        active: true,
        doctorId: switchResult.doctorId,
        organizationId: target.organizationId,
        facilityId: target.facilityId,
        departmentId: switchResult.departmentId,
      },
      facility: {
        ...target,
        role: switchResult.role,
        departmentId: switchResult.departmentId,
        doctorId: switchResult.doctorId,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
