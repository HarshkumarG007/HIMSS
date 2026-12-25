import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { API_SECURITY_HEADERS } from "./api-response";
import {
  PROTOTYPE_MODE_HEADER,
  PROTOTYPE_MODE_HEADER_VALUE,
} from "./reality/demo-enforcement";

export const CONTENT_SHA256_HEADER = "X-Content-SHA256";
export const DOCUMENT_SHA256_HEADER = "X-Document-Sha256";
export const DOCUMENT_INTEGRITY_ALGO_HEADER = "X-Document-Integrity-Algo";
export const DOCUMENT_LEGAL_NOTICE_HEADER = "X-Document-Legal-Notice";

export const DOCUMENT_LEGAL_NOTICE_VALUE =
  "Demonstration document export (HospitalOS - DEMO); synthetic data only, unvalidated, not legally binding or valid for clinical use.";

export const FHIR_LEGAL_NOTICE_VALUE =
  "Demonstration FHIR R4 Bundle (DEMO/HTEST); synthetic data only, not clinically validated, and excludes mental health notes.";

export function computeContentSha256Hex(payload: string | Uint8Array): string {
  return crypto.createHash("sha256").update(payload).digest("hex");
}

/**
 * Serializes `{ data }` once so `X-Content-SHA256` matches the exact HTTP wire
 * bytes byte-for-byte without mutating signed payloads or FHIR structures.
 */
export function jsonOkWithIntegrity<T>(
  data: T,
  options?: {
    status?: number;
    legalNotice?: string;
    documentSha256?: string;
    extraHeaders?: Record<string, string>;
  }
): NextResponse {
  const body = JSON.stringify({ data });
  const contentSha256 = computeContentSha256Hex(body);
  const headers: Record<string, string> = {
    ...API_SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
    [PROTOTYPE_MODE_HEADER]: PROTOTYPE_MODE_HEADER_VALUE,
    [DOCUMENT_INTEGRITY_ALGO_HEADER]: "SHA-256",
    [CONTENT_SHA256_HEADER]: contentSha256,
    [DOCUMENT_LEGAL_NOTICE_HEADER]:
      options?.legalNotice ?? DOCUMENT_LEGAL_NOTICE_VALUE,
    ...(options?.documentSha256
      ? { [DOCUMENT_SHA256_HEADER]: options.documentSha256 }
      : {}),
    ...(options?.extraHeaders ?? {}),
  };

  return new NextResponse(body, {
    status: options?.status ?? 200,
    headers,
  });
}

export function buildBinaryIntegrityHeaders(params: {
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
  storedSha256Hex: string;
  legalNotice?: string;
}): Record<string, string> {
  const computedSha256 = computeContentSha256Hex(params.bytes);
  return {
    ...API_SECURITY_HEADERS,
    "Content-Type": params.mimeType,
    "Content-Disposition": `attachment; filename="${params.fileName}"`,
    "Content-Length": String(params.bytes.byteLength),
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
    [PROTOTYPE_MODE_HEADER]: PROTOTYPE_MODE_HEADER_VALUE,
    [DOCUMENT_INTEGRITY_ALGO_HEADER]: "SHA-256",
    [DOCUMENT_SHA256_HEADER]: params.storedSha256Hex,
    [CONTENT_SHA256_HEADER]: computedSha256,
    [DOCUMENT_LEGAL_NOTICE_HEADER]:
      params.legalNotice ?? DOCUMENT_LEGAL_NOTICE_VALUE,
  };
}
