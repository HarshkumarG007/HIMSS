import type { OtpPurpose } from "@/generated/prisma/client";
import { serviceUnavailable } from "./errors";
import { assertSafeGatewayUrl, formatProviderRecipientPhone } from "./notification-provider";
import { maskPhoneNumber } from "./otp-crypto";
import { isDemoExternalDispatchBlocked } from "./reality/demo-enforcement";

export interface OtpDispatchRequest {
  challengeId: string;
  phone: string;
  code: string;
  purpose: OtpPurpose;
  expiresAt: Date;
  facilityCode: string;
  idempotencyKey: string;
  dltTemplateId?: string | null;
}

export interface OtpDispatchResult {
  dispatched: boolean;
  provider: string;
  isDemoStub: boolean;
  externalMessageId: string | null;
  dltTemplateId: string | null;
  /** Strictly undefined in production (never returns codes when NODE_ENV === "production"). */
  devCodeHint?: string;
}

/**
 * Transport-only OTP verification boundary (Phase 17.3-D).
 * Challenge generation, CSPRNG codes, HMAC hashing, expiry, single-use consumption,
 * attempt caps, and replay prevention live exclusively inside `otp-service.ts` (PostgreSQL).
 */
export interface VerificationProvider {
  readonly name: string;
  readonly isDemoStub: boolean;
  deliverOtp(request: OtpDispatchRequest): Promise<OtpDispatchResult>;
}

/**
 * Local development / automated-test OTP transport.
 * HARD-DISABLED in `NODE_ENV === "production"` — zero `"000000"` static fallback anywhere.
 */
export class DevOnlyStubVerificationProvider implements VerificationProvider {
  public readonly name = "DEV_ONLY_OTP_TRANSPORT";
  public readonly isDemoStub = true;

  public async deliverOtp(request: OtpDispatchRequest): Promise<OtpDispatchResult> {
    if (process.env.NODE_ENV === "production") {
      throw serviceUnavailable(
        "OTP SMS provider is not configured for production",
        "OTP_PROVIDER_NOT_CONFIGURED"
      );
    }
    const exposeHint = process.env.ALLOW_DEV_OTP_HINT !== "false";
    return {
      dispatched: false,
      provider: this.name,
      isDemoStub: true,
      externalMessageId: null,
      dltTemplateId: request.dltTemplateId ?? null,
      ...(exposeHint ? { devCodeHint: request.code } : {}),
    };
  }
}

/**
 * Production TRAI-DLT SMS OTP transport contract.
 * Works with any DLT-compliant Indian gateway proxy accepting JSON + `Idempotency-Key`.
 */
export class TraiDltOtpVerificationProvider implements VerificationProvider {
  public readonly name = "TRAI_DLT_SMS_OTP";
  public readonly isDemoStub = false;

  public async deliverOtp(request: OtpDispatchRequest): Promise<OtpDispatchResult> {
    const apiUrl = process.env.SMS_DLT_API_URL?.trim();
    const apiKey = process.env.SMS_DLT_API_KEY?.trim();
    const entityId = process.env.SMS_DLT_ENTITY_ID?.trim();
    const senderId = process.env.SMS_DLT_SENDER_ID?.trim();
    const templateId =
      request.dltTemplateId?.trim() || process.env.SMS_DLT_OTP_TEMPLATE_ID?.trim();

    if (!apiUrl || !apiKey || !entityId || !senderId || !templateId) {
      throw serviceUnavailable(
        "TRAI-DLT SMS OTP provider credentials or template ID are incomplete",
        "OTP_PROVIDER_NOT_CONFIGURED"
      );
    }

    const safeUrl = assertSafeGatewayUrl(apiUrl);
    const formattedRecipient = formatProviderRecipientPhone(request.phone, "SMS");
    if (!formattedRecipient) {
      throw serviceUnavailable(
        "OTP SMS recipient phone number is invalid",
        "OTP_INVALID_RECIPIENT"
      );
    }

    const res = await fetch(safeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "Idempotency-Key": request.idempotencyKey,
      },
      body: JSON.stringify({
        entityId,
        senderId,
        templateId,
        recipient: formattedRecipient,
        recipientMasked: maskPhoneNumber(request.phone),
        purpose: request.purpose,
        facilityCode: request.facilityCode,
        variables: {
          code: request.code,
          expiresAt: request.expiresAt.toISOString(),
        },
        idempotencyKey: request.idempotencyKey,
      }),
      signal: AbortSignal.timeout(5_000),
    });

    if (!res.ok) {
      throw serviceUnavailable(
        `OTP SMS gateway rejected delivery (HTTP ${res.status})`,
        "OTP_DELIVERY_FAILED"
      );
    }

    const data = (await res.json().catch(() => null)) as {
      messageId?: unknown;
      id?: unknown;
    } | null;
    const extId =
      typeof data?.messageId === "string"
        ? data.messageId
        : typeof data?.id === "string"
          ? data.id
          : null;

    return {
      dispatched: true,
      provider: this.name,
      isDemoStub: false,
      externalMessageId: extId,
      dltTemplateId: templateId,
    };
  }
}

export function getVerificationProvider(): VerificationProvider {
  if (isDemoExternalDispatchBlocked()) {
    if (process.env.NODE_ENV === "production") {
      throw serviceUnavailable(
        "External OTP SMS dispatch is blocked in demonstration/preview mode",
        "OTP_DEMO_BLOCKED"
      );
    }
    return new DevOnlyStubVerificationProvider();
  }
  const mode = (process.env.OTP_PROVIDER ?? "").trim().toUpperCase();
  if (
    mode === "TRAI_DLT" ||
    (process.env.NODE_ENV === "production" && process.env.SMS_DLT_API_URL?.trim())
  ) {
    return new TraiDltOtpVerificationProvider();
  }
  if (process.env.NODE_ENV === "production") {
    throw serviceUnavailable(
      "OTP SMS provider is not configured for production (demo OTP bypass is permanently disabled)",
      "OTP_PROVIDER_NOT_CONFIGURED"
    );
  }
  return new DevOnlyStubVerificationProvider();
}
