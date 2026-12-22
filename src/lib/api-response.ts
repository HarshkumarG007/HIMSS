import { NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { ZodError } from "zod";
import { AppError, payloadTooLarge } from "./errors";

export const DEFAULT_MAX_JSON_BYTES = 64 * 1024;
export const AUTH_MAX_JSON_BYTES = 4 * 1024;

export const API_SECURITY_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
} as const;

/**
 * Reads and parses a JSON request body with a hard UTF-8 byte ceiling
 * enforced on both Content-Length (fast path) and streamed bytes (chunked/spoofed).
 */
export async function readJsonBody(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
  allowEmpty = false
): Promise<unknown> {
  const contentLengthHeader = request.headers?.get("content-length");
  if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
    const trimmed = contentLengthHeader.trim();
    if (/^\d+$/.test(trimmed)) {
      const declaredLength = Number(trimmed);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        throw payloadTooLarge(
          `Request body exceeds maximum allowed size of ${maxBytes} bytes`
        );
      }
    }
  }

  let rawText: string;
  const bodyStream = request.body;
  if (bodyStream && typeof bodyStream.getReader === "function") {
    const reader = bodyStream.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw payloadTooLarge(
            `Request body exceeds maximum allowed size of ${maxBytes} bytes`
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawText = new TextDecoder("utf-8").decode(merged);
  } else {
    rawText = await request.text();
    if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
      throw payloadTooLarge(
        `Request body exceeds maximum allowed size of ${maxBytes} bytes`
      );
    }
  }

  if (allowEmpty && rawText.trim().length === 0) {
    return {};
  }
  return JSON.parse(rawText);
}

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

  const rawMessage = error instanceof Error ? error.message : "Unknown error";
  const isPrivilegeOrTriggerAlert =
    /\b42501\b|permission denied|AuditLog is append-only|must be owner/i.test(rawMessage);
  const isConnectivityAlert =
    /\bP100[12]\b|Can't reach database server|ECONNREFUSED|ETIMEDOUT/i.test(rawMessage);

  if (isPrivilegeOrTriggerAlert) {
    console.error(
      "[DB_SECURITY_ALERT]",
      JSON.stringify({
        category: "POSTGRES_PRIVILEGE_OR_TRIGGER_VIOLATION",
        code: /\b42501\b/.test(rawMessage) ? "42501" : "AUDIT_TRIGGER_OR_OWNER",
        timestamp: new Date().toISOString(),
      })
    );
  } else if (isConnectivityAlert) {
    console.error(
      "[DB_CONNECTIVITY_ALERT]",
      JSON.stringify({
        category: "POSTGRES_UNREACHABLE",
        code: rawMessage.match(/\bP100[12]\b/)?.[0] ?? "DB_CONNECTIVITY",
        timestamp: new Date().toISOString(),
      })
    );
  } else {
    // E-M16: Never emit raw exception/Prisma messages that may carry query fragments or PII.
    const errName = error instanceof Error ? error.name : "UnknownError";
    const rawCode =
      error && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    const errCode = rawCode && /^[A-Z0-9_.-]{1,40}$/i.test(rawCode) ? rawCode : undefined;
    console.error(
      "[API_ERROR]",
      JSON.stringify({
        name: errName,
        ...(errCode ? { code: errCode } : {}),
        timestamp: new Date().toISOString(),
      })
    );
  }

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
