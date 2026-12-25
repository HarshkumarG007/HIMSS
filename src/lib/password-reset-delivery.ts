import { createHmac, hkdfSync, randomBytes } from "node:crypto";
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

const RESET_HMAC_SALT = Buffer.from("himss-password-reset-salt-v1", "utf8");
const RESET_HMAC_INFO = Buffer.from("himss:password-reset-hmac:v1", "utf8");
let warnedFallbackResetSecret = false;

function getResetHmacKey(): Buffer {
  const dedicated = process.env.PASSWORD_RESET_HMAC_SECRET?.trim();
  if (dedicated) {
    // F-06: NEVER silently fall back when a dedicated secret is set too short.
    if (dedicated.length < 32) {
      throw serviceUnavailable(
        "PASSWORD_RESET_HMAC_SECRET must be at least 32 characters long",
        "PASSWORD_RESET_SECRET_INVALID"
      );
    }
    return Buffer.from(hkdfSync("sha256", Buffer.from(dedicated, "utf8"), RESET_HMAC_SALT, RESET_HMAC_INFO, 32));
  }

  const authSecret = process.env.AUTH_SECRET?.trim();
  if (authSecret) {
    if (process.env.NODE_ENV === "production" && authSecret.length < 32) {
      throw serviceUnavailable(
        "AUTH_SECRET must be at least 32 characters long in production for password reset signing",
        "PASSWORD_RESET_SECRET_INVALID"
      );
    }
    if (authSecret.length >= 16) {
      if (process.env.NODE_ENV === "production" && !warnedFallbackResetSecret) {
        warnedFallbackResetSecret = true;
        console.warn(
          "[AUTH_CONFIG] Dedicated PASSWORD_RESET_HMAC_SECRET is unset; deriving reset HMAC key via HKDF from AUTH_SECRET."
        );
      }
      return Buffer.from(hkdfSync("sha256", Buffer.from(authSecret, "utf8"), RESET_HMAC_SALT, RESET_HMAC_INFO, 32));
    }
  }

  throw serviceUnavailable(
    "Set PASSWORD_RESET_HMAC_SECRET (32+ chars) or AUTH_SECRET (32+ chars in prod) to enable password reset hashing",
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
      signal: AbortSignal.timeout(5_000),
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

import { isDemoExternalDispatchBlocked } from "@/lib/reality/demo-enforcement";

let warnedDemoResetInProd = false;

export function getPasswordResetDeliveryProvider(): PasswordResetDeliveryProvider {
  if (isDemoExternalDispatchBlocked()) {
    return new DemoNoopPasswordResetProvider();
  }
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

/**
 * Validates and parses the configured `APP_ORIGIN` (F-02 / F-10.10):
 * - In production, `APP_ORIGIN` must be present and valid `https:` (loopback `http://127.0.0.1`
 *   or `http://localhost` is allowed strictly when `COOKIE_SECURE=false` for local E2E).
 */
export function resolveResetBaseOrigin(fallbackOrigin?: string): string {
  const configured = process.env.APP_ORIGIN?.split(",")[0]?.trim();
  if (configured) {
    let parsed: URL;
    try {
      parsed = new URL(configured);
    } catch {
      throw serviceUnavailable(
        "APP_ORIGIN is malformed for password reset links",
        "APP_ORIGIN_NOT_CONFIGURED"
      );
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw serviceUnavailable(
        "APP_ORIGIN must use https: (or loopback http: only with COOKIE_SECURE=false)",
        "APP_ORIGIN_NOT_CONFIGURED"
      );
    }
    if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
      const isLoopback =
        parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
      if (!(isLoopback && process.env.COOKIE_SECURE === "false")) {
        throw serviceUnavailable(
          "APP_ORIGIN must use https: in production password reset links",
          "APP_ORIGIN_NOT_CONFIGURED"
        );
      }
    }
    return parsed.origin;
  }

  // Prevent Host-header poisoning in production reset emails.
  if (process.env.NODE_ENV === "production") {
    throw serviceUnavailable(
      "APP_ORIGIN must be explicitly configured for production password reset links",
      "APP_ORIGIN_NOT_CONFIGURED"
    );
  }
  if (!fallbackOrigin) {
    throw serviceUnavailable(
      "Unable to resolve origin for password reset link",
      "APP_ORIGIN_NOT_CONFIGURED"
    );
  }
  return new URL(fallbackOrigin).origin;
}

export function assertPasswordResetDeliveryReady(): PasswordResetDeliveryProvider {
  const provider = getPasswordResetDeliveryProvider();
  if (provider instanceof UnconfiguredProductionPasswordResetProvider) {
    throw serviceUnavailable(
      "Password reset delivery provider is not configured for production",
      "PASSWORD_RESET_DELIVERY_NOT_CONFIGURED"
    );
  }
  // F-02: Validate APP_ORIGIN AND HMAC signing secret BEFORE rate-limit/DB mutations so
  // broken configuration fails uniformly for ALL emails (zero account-enumeration oracle).
  if (process.env.NODE_ENV === "production") {
    resolveResetBaseOrigin();
  }
  return provider;
}

export function buildPasswordResetUrl(rawToken: string, fallbackOrigin: string): string {
  const origin = resolveResetBaseOrigin(fallbackOrigin);
  const url = new URL("/reset-password", origin);
  url.searchParams.set("token", rawToken);
  return url.toString();
}
