import { cookies } from "next/headers";
import {
  clearSessionCookie,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";

export async function POST() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      const payload = await verifySessionToken(token);
      if (payload?.sub) {
        await prisma.user
          .updateMany({
            where: { id: payload.sub },
            data: { sessionVersion: { increment: 1 } },
          })
          .catch(() => {});
      }
    }

    await clearSessionCookie();
    return ok({ loggedOut: true });
  } catch (error) {
    return handleApiError(error);
  }
}
