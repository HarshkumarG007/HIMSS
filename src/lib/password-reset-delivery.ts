import { createHmac, randomBytes } from "node:crypto";
import { serviceUnavailable } from "./errors";

export interface PasswordResetDispatchResult {
  delivered: boolean;
  provider: string;
}

export interface PasswordResetDeliveryProvider {
  readonly name: string;
  readonly configuredForProduction: boolean;
  sendResetLink(params: {
    toEmail: string;
    recipientName: string;
    resetUrl: string;
    expiresAt: Date;
  }): Promise<PasswordResetDispatchResult>;
}

function getResetHmacKey(): Buffer {
  const dedicated = process.env.PASSWORD_RESET_HMAC_SECRET?.trim();
  if (dedicated && dedicated.length >= 32) {
    return createHmac("sha256", dedicated).update("himss:password-reset-hmac:v1", "utf8").digest();
  }
  const authSecret = process.env.AUTH_SECRET?.trim();
  if (authSecret && authSecret.length >= 16) {
    return createHmac("sha256", authSecret).update("himss:password-reset-hmac:v1", "utf8").digest();
  }
  if (process.env.NODE_ENV === "production") {
    throw serviceUnavailable(
      "Password reset signing secret is not configured",
      "PASSWORD_RESET_SECRET_NOT_CONFIGURED"
    );
  }
  throw serviceUnavailable(
    "Set PASSWORD_RESET_HMAC_SECRET (or AUTH_SECRET) to enable password reset hashing",
    "PASSWORD_RESET_SECRET_NOT_CONFIGURED"
  );
}

/** Generates a 256-bit CSPRNG password reset token and its domain-separated HMAC-SHA256 digest. */
export function generatePasswordResetToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString("base64url");
  return { rawToken, tokenHash: hashPasswordResetToken(rawToken) };
}

export function hashPasswordResetToken(rawToken: string): string {
  return createHmac("sha256", getResetHmacKey())
    .update(`reset:${rawToken.trim()}`, "utf8")
    .digest("hex");
}

/** Fails closed in production when no real email/SMS password reset provider is configured. */
class UnconfiguredProductionPasswordResetProvider implements PasswordResetDeliveryProvider {
  readonly name = "UNCONFIGURED_PROD";
  readonly configuredForProduction = false;

  async sendResetLink(): Promise<PasswordResetDispatchResult> {
    throw serviceUnavailable(
      "Password reset delivery provider is not configured for production",
      "PASSWORD_RESET_DELIVERY_NOT_CONFIGURED"
    );
  }
}

/** Demo-only non-production sink; NEVER logs or echoes the raw reset token. */
class DemoNoopPasswordResetProvider implements PasswordResetDeliveryProvider {
  readonly name = "DEMO_NOOP";
  readonly configuredForProduction = false;

  async sendResetLink(): Promise<PasswordResetDispatchResult> {
    return { delivered: true, provider: this.name };
  }
}

/** Resend HTTPS email adapter contract (activated only when RESEND_API_KEY + sender are set). */
class ResendPasswordResetProvider implements PasswordResetDeliveryProvider {
  readonly name = "RESEND_EMAIL";
  readonly configuredForProduction = true;

  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string
  ) {}

  async sendResetLink(params: {
    toEmail: string;
    recipientName: string;
    resetUrl: string;
    expiresAt: Date;
  }): Promise<PasswordResetDispatchResult> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [params.toEmail],
        subject: "HIMSS Portal — Password Reset Request",
        text: [
          `Hello ${params.recipientName},`,
          "",
          "Use the link below to reset your HIMSS Portal password:",
          params.resetUrl,
          "",
          `This link expires at ${params.expiresAt.toISOString()} and can be used once.`,
          "Resetting your password does NOT disable two-factor authentication (MFA).",
          "If you did not request this reset, ignore this email.",
        ].join("\n"),
      }),
    });
    if (!res.ok) {
      throw serviceUnavailable(
        "Unable to dispatch password reset message right now",
        "PASSWORD_RESET_PROVIDER_ERROR"
      );
    }
    return { delivered: true, provider: this.name };
  }
}

let warnedDemoResetInProd = false;

export function getPasswordResetDeliveryProvider(): PasswordResetDeliveryProvider {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.PASSWORD_RESET_FROM_EMAIL?.trim();
  if (resendKey && fromEmail) {
    return new ResendPasswordResetProvider(resendKey, fromEmail);
  }
  if (process.env.NODE_ENV === "production") {
    if (process.env.ALLOW_DEMO_PASSWORD_RESET !== "true") {
      return new UnconfiguredProductionPasswordResetProvider();
    }
    if (!warnedDemoResetInProd) {
      warnedDemoResetInProd = true;
      console.warn(
        "[SECURITY_WARNING] ALLOW_DEMO_PASSWORD_RESET=true in production — password reset emails are disabled (DEMO_NOOP)."
      );
    }
  }
  return new DemoNoopPasswordResetProvider();
}

export function assertPasswordResetDeliveryReady(): PasswordResetDeliveryProvider {
  const provider = getPasswordResetDeliveryProvider();
  if (provider instanceof UnconfiguredProductionPasswordResetProvider) {
    throw serviceUnavailable(
      "Password reset delivery provider is not configured for production",
      "PASSWORD_RESET_DELIVERY_NOT_CONFIGURED"
    );
  }
  return provider;
}

export function buildPasswordResetUrl(rawToken: string, fallbackOrigin: string): string {
  const configured = process.env.APP_ORIGIN?.split(",")[0]?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    const url = new URL("/reset-password", configured);
    url.searchParams.set("token", rawToken);
    return url.toString();
  }
  // Prevent Host-header poisoning in production reset emails.
  if (process.env.NODE_ENV === "production") {
    throw serviceUnavailable(
      "APP_ORIGIN must be explicitly configured for production password reset links",
      "APP_ORIGIN_NOT_CONFIGURED"
    );
  }
  const url = new URL("/reset-password", fallbackOrigin);
  url.searchParams.set("token", rawToken);
  return url.toString();
}
