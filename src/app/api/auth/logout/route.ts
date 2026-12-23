import { cookies } from "next/headers";
import {
  clearSessionCookie,
  readSessionCookieToken,
  verifySessionToken,
} from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { withTenantTransaction } from "@/lib/prisma";
import { isValidTenantId } from "@/lib/tenant";

export async function POST() {
  try {
    const cookieStore = await cookies();
    const token = readSessionCookieToken(cookieStore);
    if (token) {
      const payload = await verifySessionToken(token);
      if (
        payload?.sub &&
        isValidTenantId(payload.orgId) &&
        isValidTenantId(payload.facId)
      ) {
        await withTenantTransaction(
          {
            organizationId: payload.orgId,
            facilityId: payload.facId,
            userId: payload.sub,
          },
          async (tx) => {
            await tx.user.updateMany({
              where: { id: payload.sub, sessionVersion: payload.ver ?? 1 },
              data: { sessionVersion: { increment: 1 } },
            });
          }
        ).catch(() => {});
      }
    }

    await clearSessionCookie();
    return ok({ loggedOut: true });
  } catch (error) {
    return handleApiError(error);
  }
}
