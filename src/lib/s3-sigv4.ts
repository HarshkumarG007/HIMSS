import { createHash, createHmac } from "node:crypto";
import { AppError } from "./errors";
import { isDemoExternalDispatchBlocked } from "./reality/demo-enforcement";

/**
 * Pure AWS Signature Version 4 (SigV4) request-signing helper for self-hosted
 * MinIO / S3-compatible private object storage (zero paid SDK bloat).
 *
 * Fails closed whenever running in DEMO/Preview mode or missing India-region config.
 */

export interface S3SigV4Config {
  endpoint: string; // e.g. https://s3.ap-south-1.amazonaws.com or https://minio.internal
  region: string; // e.g. ap-south-1
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

export function resolveS3SigV4Config(): S3SigV4Config | null {
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const region = process.env.S3_REGION?.trim() || "ap-south-1";
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  if (!endpoint.startsWith("https://")) {
    throw new AppError(503, "S3_HTTPS_REQUIRED", "S3_ENDPOINT must use https://");
  }
  return { endpoint: endpoint.replace(/\/+$/, ""), region, bucket, accessKeyId, secretAccessKey };
}

export function signS3ObjectRequest(params: {
  config: S3SigV4Config;
  method: "GET" | "PUT";
  objectKey: string;
  payloadHashHex: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const parsed = new URL(`${params.config.endpoint}/${params.config.bucket}/${params.objectKey}`);
  const host = parsed.host;
  const canonicalUri = parsed.pathname;

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${params.payloadHashHex}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    params.method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    params.payloadHashHex,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${params.config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, params.config.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  return {
    url: parsed.toString(),
    headers: {
      Host: host,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": params.payloadHashHex,
      Authorization: `AWS4-HMAC-SHA256 Credential=${params.config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export async function putS3PrivateObject(objectKey: string, bytes: Buffer): Promise<void> {
  if (isDemoExternalDispatchBlocked()) {
    throw new AppError(503, "S3_DEMO_BLOCKED", "External S3 storage writes are blocked in demo/preview mode");
  }
  const config = resolveS3SigV4Config();
  if (!config) {
    throw new AppError(
      503,
      "S3_ADAPTER_NOT_ENABLED",
      "S3_PRIVATE storage adapter requires India-region bucket credentials at hospital deployment"
    );
  }
  const signed = signS3ObjectRequest({
    config,
    method: "PUT",
    objectKey,
    payloadHashHex: sha256Hex(bytes),
  });
  const res = await fetch(signed.url, {
    method: "PUT",
    headers: signed.headers,
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new AppError(502, "S3_PUT_FAILED", `Private object store rejected PUT (HTTP ${res.status})`);
  }
}

export async function getS3PrivateObject(objectKey: string): Promise<Buffer> {
  if (isDemoExternalDispatchBlocked()) {
    throw new AppError(503, "S3_DEMO_BLOCKED", "External S3 storage reads are blocked in demo/preview mode");
  }
  const config = resolveS3SigV4Config();
  if (!config) {
    throw new AppError(
      503,
      "S3_ADAPTER_NOT_ENABLED",
      "S3_PRIVATE storage adapter is not enabled in this environment"
    );
  }
  const signed = signS3ObjectRequest({
    config,
    method: "GET",
    objectKey,
    payloadHashHex: sha256Hex(""),
  });
  const res = await fetch(signed.url, {
    method: "GET",
    headers: signed.headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new AppError(502, "S3_GET_FAILED", `Private object store rejected GET (HTTP ${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}
