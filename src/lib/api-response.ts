import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { AppError } from "./errors";

export const API_SECURITY_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
} as const;

export function ok<T>(
  data: T,
  status = 200,
  meta?: Record<string, unknown>,
  extraHeaders?: Record<string, string>
) {
  return NextResponse.json(meta ? { data, meta } : { data }, {
    status,
    headers: extraHeaders
      ? { ...API_SECURITY_HEADERS, ...extraHeaders }
      : API_SECURITY_HEADERS,
  });
}

export function created<T>(data: T) {
  return NextResponse.json(
    { data },
    { status: 201, headers: API_SECURITY_HEADERS }
  );
}

export function handleApiError(error: unknown) {
  if (error instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      },
      {
        status: error.statusCode,
        headers: { ...API_SECURITY_HEADERS, ...(error.headers ?? {}) },
      }
    );
  }

  if (error instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of error.issues) {
      const path = issue.path.join(".") || "_root";
      if (!fieldErrors[path]) {
        fieldErrors[path] = [];
      }
      fieldErrors[path].push(issue.message);
    }

    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Input validation failed",
          details: fieldErrors,
        },
      },
      { status: 400, headers: API_SECURITY_HEADERS }
    );
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return NextResponse.json(
        {
          error: {
            code: "UNIQUE_CONSTRAINT",
            message: "A conflicting record already exists",
          },
        },
        { status: 409, headers: API_SECURITY_HEADERS }
      );
    }

    if (error.code === "P2025") {
      return NextResponse.json(
        {
          error: {
            code: "NOT_FOUND",
            message: "Requested record was not found",
          },
        },
        { status: 404, headers: API_SECURITY_HEADERS }
      );
    }

    if (error.code === "P2003") {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_REFERENCE",
            message: "Referenced record does not exist",
          },
        },
        { status: 400, headers: API_SECURITY_HEADERS }
      );
    }

    if (error.code === "P2004" || error.message.includes("violates check constraint")) {
      return NextResponse.json(
        {
          error: {
            code: "CONSTRAINT_VIOLATION",
            message: "Requested values violate database integrity constraints",
          },
        },
        { status: 422, headers: API_SECURITY_HEADERS }
      );
    }
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_JSON",
          message: "Malformed JSON request body",
        },
      },
      { status: 400, headers: API_SECURITY_HEADERS }
    );
  }

  console.error("[API_ERROR]", error instanceof Error ? error.message : "Unknown error");

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
      },
    },
    { status: 500, headers: API_SECURITY_HEADERS }
  );
}
