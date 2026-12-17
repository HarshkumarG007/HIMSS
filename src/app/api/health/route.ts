import { prisma } from "@/lib/prisma";
import { API_SECURITY_HEADERS, ok } from "@/lib/api-response";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return ok({
      status: "ok",
      db: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "[DB_CONNECTIVITY_ALERT]",
      JSON.stringify({
        route: "/api/health",
        category: "POSTGRES_UNREACHABLE",
        code:
          error instanceof Error && /\bP100[12]\b/.test(error.message)
            ? error.message.match(/\bP100[12]\b/)?.[0]
            : "DB_UNAVAILABLE",
        timestamp: new Date().toISOString(),
      })
    );
    return NextResponse.json(
      {
        error: {
          code: "DB_UNAVAILABLE",
          message: "Database connection unavailable",
        },
      },
      { status: 503, headers: API_SECURITY_HEADERS }
    );
  }
}
