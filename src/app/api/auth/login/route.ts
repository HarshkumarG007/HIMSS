import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/password";
import { setSessionCookie, signSessionToken } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { unauthorized } from "@/lib/errors";
import { loginSchema } from "@/validators/auth";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, password } = loginSchema.parse(body);

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        role: true,
        active: true,
        doctorProfile: {
          select: { id: true },
        },
      },
    });

    if (!user) {
      throw unauthorized("Invalid email or password");
    }

    if (!user.active) {
      throw unauthorized("This account has been deactivated. Contact an administrator.");
    }

    const passwordMatches = await verifyPassword(password, user.passwordHash);
    if (!passwordMatches) {
      throw unauthorized("Invalid email or password");
    }

    const token = await signSessionToken({
      sub: user.id,
      role: user.role,
      name: user.name,
    });

    await setSessionCookie(token);

    return ok({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        active: user.active,
        doctorId: user.doctorProfile?.id ?? null,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
