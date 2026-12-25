import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DocumentStorageDriver } from "@/generated/prisma/client";
import { AppError, badRequest } from "./errors";
import { getS3PrivateObject, putS3PrivateObject } from "./s3-sigv4";

/**
 * Pluggable Private Document Storage Adapter (Slice 4).
 *
 * SECURITY INVARIANTS:
 *  - ZERO public URLs. Access is strictly server-mediated after auth + RBAC + care-relation checks.
 *  - Magic-byte inspection validates real PDF / PNG / JPEG content (never trusts client MIME).
 *  - Server-generated opaque tenant-scoped storage keys prevent path traversal & filename collisions.
 *  - Defaults to `METADATA_ONLY` when no private storage env var is configured (₹0 free-tier safe).
 *  - `LOCAL_PRIVATE` enforces `path.resolve` root containment, 0600 mode, and SHA-256 read verification.
 *  - `S3_PRIVATE` fails closed until India-region (`ap-south-1` / MinIO) credentials are provisioned.
 */

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MiB

export const ALLOWED_DOCUMENT_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export type AllowedDocumentMime = (typeof ALLOWED_DOCUMENT_MIMES)[number];

export function sanitizeDocumentFileName(raw: string): string {
  const base = path.posix.basename(raw.replaceAll("\\", "/")).trim();
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw badRequest("Invalid document file name");
  }
  return cleaned;
}

export function computeBufferSha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyAllowedMimeAndMagicBytes(
  mimeType: string,
  bytes: Buffer
): AllowedDocumentMime {
  if (!bytes || bytes.length < 4 || bytes.length > MAX_DOCUMENT_BYTES) {
    throw badRequest(`Document size must be between 4 bytes and ${MAX_DOCUMENT_BYTES} bytes`);
  }
  if (mimeType === "application/pdf") {
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw badRequest("File content does not match declared application/pdf signature");
    }
    return "application/pdf";
  }
  if (mimeType === "image/png") {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (bytes.length < 8 || !bytes.subarray(0, 8).equals(pngSig)) {
      throw badRequest("File content does not match declared image/png signature");
    }
    return "image/png";
  }
  if (mimeType === "image/jpeg") {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
      throw badRequest("File content does not match declared image/jpeg signature");
    }
    return "image/jpeg";
  }
  throw badRequest("Unsupported document MIME type (allowed: application/pdf, image/png, image/jpeg)");
}

export function buildOpaqueStorageKey(
  organizationId: string,
  facilityId: string,
  patientId: string,
  mimeType: AllowedDocumentMime
): string {
  const ext = mimeType === "application/pdf" ? "pdf" : mimeType === "image/png" ? "png" : "jpg";
  return `${organizationId}/${facilityId}/${patientId}/${randomUUID()}.${ext}`;
}

export function resolveConfiguredStorageDriver(): DocumentStorageDriver {
  const raw = process.env.HIMSS_DOCUMENT_STORAGE_DRIVER?.trim().toUpperCase();
  if (raw === "LOCAL_PRIVATE") return "LOCAL_PRIVATE";
  if (raw === "S3_PRIVATE") return "S3_PRIVATE";
  return "METADATA_ONLY";
}

function resolveSafeLocalPath(storageKey: string): string {
  const rootDir = process.env.HIMSS_DOCUMENT_STORAGE_DIR?.trim();
  if (!rootDir) {
    throw new AppError(
      503,
      "DOCUMENT_STORAGE_NOT_CONFIGURED",
      "HIMSS_DOCUMENT_STORAGE_DIR is not configured for LOCAL_PRIVATE storage"
    );
  }
  if (!/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-f0-9-]+\.(pdf|png|jpg)$/.test(storageKey)) {
    throw badRequest("Invalid document storage key");
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, storageKey);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw badRequest("Storage path escape rejected");
  }
  return resolvedTarget;
}

export async function writePrivateDocumentBytes(
  driver: DocumentStorageDriver,
  storageKey: string,
  bytes: Buffer
): Promise<void> {
  if (driver === "METADATA_ONLY") {
    return;
  }
  if (driver === "S3_PRIVATE") {
    await putS3PrivateObject(storageKey, bytes);
    return;
  }
  const target = resolveSafeLocalPath(storageKey);
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await fs.writeFile(target, bytes, { mode: 0o600 });
}

export async function readPrivateDocumentBytes(
  driver: DocumentStorageDriver,
  storageKey: string,
  expectedSha256Hex: string
): Promise<Buffer> {
  if (driver === "METADATA_ONLY") {
    throw new AppError(
      503,
      "DOCUMENT_STORAGE_NOT_CONFIGURED",
      "Document is stored as metadata only; enable LOCAL_PRIVATE (on-prem) or S3_PRIVATE (ap-south-1) to retrieve binary bytes"
    );
  }
  if (driver === "S3_PRIVATE") {
    const bytes = await getS3PrivateObject(storageKey);
    if (computeBufferSha256(bytes) !== expectedSha256Hex) {
      throw new AppError(
        500,
        "DOCUMENT_CHECKSUM_MISMATCH",
        "Stored S3 document failed SHA-256 integrity verification"
      );
    }
    return bytes;
  }
  const target = resolveSafeLocalPath(storageKey);
  const bytes = await fs.readFile(target);
  const actualHash = computeBufferSha256(bytes);
  if (actualHash !== expectedSha256Hex) {
    throw new AppError(
      500,
      "DOCUMENT_CHECKSUM_MISMATCH",
      "Stored document failed SHA-256 integrity verification"
    );
  }
  return bytes;
}
