/**
 * Asynchronous Notification Provider Abstraction & External Adapters (ADR-030 / Phase 17.3-D).
 * Decoupled from transactional queue writes: delivery failures NEVER roll back
 * a committed booking, token issuance, or queue transition.
 */

import { isDemoExternalDispatchBlocked } from "@/lib/reality/demo-enforcement";

export type NotificationChannel = "SMS" | "WHATSAPP" | "IN_APP";

export type NotificationTemplate =
  | "BOOKING_CONFIRMED"
  | "TOKEN_CALLED"
  | "BOOKING_CANCELLED"
  | "WAITLIST_OFFER";

export interface NotificationMessage {
  channel: NotificationChannel;
  recipientMasked: string;
  /** Optional E.164 destination used strictly by real external providers (never stored in NotificationDelivery). */
  recipientPhone?: string;
  template: NotificationTemplate;
  tokenDisplay: string;
  facilityCode: string;
  idempotencyKey?: string;
  dltTemplateId?: string | null;
  params?: Record<string, string>;
}

export interface NotificationResult {
  queued: boolean;
  provider: string;
  isDemoStub: boolean;
  externalMessageId?: string | null;
  dltTemplateId?: string | null;
  providerStatus?: "ACCEPTED" | "DELIVERED" | "FAILED" | "REJECTED" | "DEMO_NOOP" | "CONSENT_REQUIRED";
  error?: string | null;
}

export interface NotificationReconciliationResult {
  status: "PENDING" | "SENT" | "DELIVERED" | "FAILED";
  lastError?: string | null;
}

export interface NotificationProvider {
  readonly name: string;
  readonly isDemoStub: boolean;
  enqueue(msg: NotificationMessage): Promise<NotificationResult>;
  reconcileStatus?(
    externalMessageId: string,
    channel?: NotificationChannel
  ): Promise<NotificationReconciliationResult>;
}

import { normalizeCanonicalPhone } from "@/lib/patient-identity";

export function assertSafeGatewayUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.username || parsed.password) {
    throw new Error("Notification gateway URL must not embed credentials");
  }
  const isLocalHttp =
    process.env.NODE_ENV !== "production" &&
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (parsed.protocol !== "https:" && !isLocalHttp) {
    throw new Error(`Notification gateway URL must use https:// (got ${parsed.protocol})`);
  }
  return parsed.toString();
}

function sanitizeGatewayErrorCode(rawError: unknown, fallback: string): string {
  if (typeof rawError === "string" && /^[A-Z0-9_.-]{1,64}$/i.test(rawError.trim())) {
    return rawError.trim();
  }
  return fallback;
}

export function formatProviderRecipientPhone(
  rawPhone: string,
  channel: NotificationChannel
): string {
  const canonical = normalizeCanonicalPhone(rawPhone);
  if (canonical.length < 10 || canonical.length > 15) {
    return "";
  }
  if (channel === "WHATSAPP") {
    // Meta Cloud API requires country code + digits without leading '+'
    return canonical.length === 10 ? `91${canonical}` : canonical;
  }
  // TRAI-DLT SMS gateway E.164 format
  return canonical.length === 10 ? `+91${canonical}` : `+${canonical}`;
}

export class DemoNoOpNotificationProvider implements NotificationProvider {
  public readonly name = "DEMO_NOOP_NOTIFIER";
  public readonly isDemoStub = true;

  public async enqueue(msg: NotificationMessage): Promise<NotificationResult> {
    void msg;
    return {
      queued: false,
      provider: this.name,
      isDemoStub: true,
      externalMessageId: null,
      dltTemplateId: null,
      providerStatus: "DEMO_NOOP",
    };
  }
}

/**
 * Production fail-closed notification provider (E-H10).
 * Returned when NODE_ENV === "production" with zero SMS/WhatsApp provider variables configured
 * (unless ALLOW_DEMO_NOTIFICATIONS === "true" is explicitly opted in for synthetic demos).
 */
export class UnconfiguredProductionNotificationProvider implements NotificationProvider {
  public readonly name = "UNCONFIGURED_NOTIFIER";
  public readonly isDemoStub = false;

  public async enqueue(msg: NotificationMessage): Promise<NotificationResult> {
    void msg;
    return {
      queued: false,
      provider: this.name,
      isDemoStub: false,
      externalMessageId: null,
      dltTemplateId: null,
      providerStatus: "REJECTED",
      error: "NOTIFICATION_PROVIDER_NOT_CONFIGURED",
    };
  }
}

function parseTemplateMap(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * TRAI-DLT-compliant Indian SMS gateway boundary.
 * Propagates `Idempotency-Key`, DLT `entityId`/`senderId`/`templateId`, and supports delivery reconciliation.
 */
export class TraiDltSmsAdapter implements NotificationProvider {
  public readonly name = "TRAI_DLT_SMS";
  public readonly isDemoStub = false;

  public async enqueue(msg: NotificationMessage): Promise<NotificationResult> {
    const apiUrl = process.env.SMS_DLT_API_URL?.trim();
    const apiKey = process.env.SMS_DLT_API_KEY?.trim();
    const entityId = process.env.SMS_DLT_ENTITY_ID?.trim();
    const senderId = process.env.SMS_DLT_SENDER_ID?.trim();
    const templates = parseTemplateMap(process.env.SMS_DLT_TEMPLATE_MAP_JSON);
    const dltTemplateId = msg.dltTemplateId?.trim() || templates[msg.template] || null;

    if (!apiUrl || !apiKey || !entityId || !senderId || !dltTemplateId) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId,
        providerStatus: "REJECTED",
        error: "TRAI-DLT SMS adapter missing credentials or registered template ID",
      };
    }

    let safeUrl: string;
    try {
      safeUrl = assertSafeGatewayUrl(apiUrl);
    } catch (err) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId,
        providerStatus: "REJECTED",
        error: err instanceof Error ? err.message : "Invalid SMS gateway URL",
      };
    }

    const formattedRecipient = msg.recipientPhone
      ? formatProviderRecipientPhone(msg.recipientPhone, "SMS")
      : "";
    if (!formattedRecipient) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId,
        providerStatus: "REJECTED",
        error: "Valid SMS recipient phone is required",
      };
    }

    const res = await fetch(safeUrl, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(msg.idempotencyKey ? { "Idempotency-Key": msg.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        entityId,
        senderId,
        templateId: dltTemplateId,
        recipient: formattedRecipient,
        recipientMasked: msg.recipientMasked,
        template: msg.template,
        tokenDisplay: msg.tokenDisplay,
        facilityCode: msg.facilityCode,
        params: msg.params ?? {},
        idempotencyKey: msg.idempotencyKey ?? null,
      }),
      signal: AbortSignal.timeout(5_000),
    });

    if (!res.ok) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId,
        providerStatus: "FAILED",
        error: `TRAI-DLT gateway HTTP ${res.status}`,
      };
    }

    const body = (await res.json().catch(() => null)) as {
      messageId?: unknown;
      id?: unknown;
    } | null;
    const extId =
      typeof body?.messageId === "string"
        ? body.messageId
        : typeof body?.id === "string"
          ? body.id
          : null;

    return {
      queued: true,
      provider: this.name,
      isDemoStub: false,
      externalMessageId: extId,
      dltTemplateId,
      providerStatus: "ACCEPTED",
    };
  }

  public async reconcileStatus(externalMessageId: string): Promise<NotificationReconciliationResult> {
    const statusUrl = process.env.SMS_DLT_STATUS_URL?.trim();
    const apiKey = process.env.SMS_DLT_API_KEY?.trim();
    if (!statusUrl || !apiKey) {
      return { status: "PENDING", lastError: "SMS status reconciliation URL not configured" };
    }
    const url = new URL(assertSafeGatewayUrl(statusUrl));
    url.searchParams.set("messageId", externalMessageId);
    const res = await fetch(url.toString(), {
      method: "GET",
      redirect: "error",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      return { status: "PENDING", lastError: `Status check HTTP ${res.status}` };
    }
    const data = (await res.json().catch(() => null)) as { status?: unknown; error?: unknown } | null;
    const raw = typeof data?.status === "string" ? data.status.toUpperCase() : "PENDING";
    if (raw === "DELIVERED") return { status: "DELIVERED" };
    if (raw === "SENT" || raw === "ACCEPTED") return { status: "SENT" };
    if (raw === "FAILED" || raw === "REJECTED" || raw === "UNDELIVERED") {
      return { status: "FAILED", lastError: sanitizeGatewayErrorCode(data?.error, raw) };
    }
    return { status: "PENDING" };
  }
}

/**
 * WhatsApp Business API integration boundary (Meta Cloud API compatible).
 * Propagates `Idempotency-Key`, approved template name, and delivery status lookup.
 */
export class WhatsAppBusinessAdapter implements NotificationProvider {
  public readonly name = "WHATSAPP_BUSINESS_API";
  public readonly isDemoStub = false;

  public async enqueue(msg: NotificationMessage): Promise<NotificationResult> {
    const apiUrl = process.env.WHATSAPP_API_URL?.trim();
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    const templates = parseTemplateMap(process.env.WHATSAPP_TEMPLATE_MAP_JSON);
    const templateName = msg.dltTemplateId?.trim() || templates[msg.template] || null;

    if (!apiUrl || !accessToken || !phoneNumberId || !templateName) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId: templateName,
        providerStatus: "REJECTED",
        error: "WhatsApp Business adapter missing credentials or approved template name",
      };
    }
    if (!/^\d{5,30}$/.test(phoneNumberId)) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId: templateName,
        providerStatus: "REJECTED",
        error: "Invalid WhatsApp phone number ID format",
      };
    }

    let safeEndpoint: string;
    try {
      safeEndpoint = assertSafeGatewayUrl(`${apiUrl.replace(/\/+$/, "")}/${phoneNumberId}/messages`);
    } catch (err) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId: templateName,
        providerStatus: "REJECTED",
        error: err instanceof Error ? err.message : "Invalid WhatsApp gateway URL",
      };
    }
    const formattedTo = msg.recipientPhone
      ? formatProviderRecipientPhone(msg.recipientPhone, "WHATSAPP")
      : "";
    if (!formattedTo) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId: templateName,
        providerStatus: "REJECTED",
        error: "WhatsApp recipient phone is required",
      };
    }

    // Note: Meta Cloud API does not accept non-standard Idempotency-Key headers (omitted cleanly).
    const res = await fetch(safeEndpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: formattedTo,
        type: "template",
        template: {
          name: templateName,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG?.trim() || "en" },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: msg.tokenDisplay },
                { type: "text", text: msg.facilityCode },
              ],
            },
          ],
        },
      }),
      signal: AbortSignal.timeout(5_000),
    });

    if (!res.ok) {
      return {
        queued: false,
        provider: this.name,
        isDemoStub: false,
        dltTemplateId: templateName,
        providerStatus: "FAILED",
        error: `WhatsApp API HTTP ${res.status}`,
      };
    }

    const data = (await res.json().catch(() => null)) as {
      messages?: Array<{ id?: unknown }>;
    } | null;
    const extId =
      typeof data?.messages?.[0]?.id === "string" ? data.messages[0].id : null;

    return {
      queued: true,
      provider: this.name,
      isDemoStub: false,
      externalMessageId: extId,
      dltTemplateId: templateName,
      providerStatus: "ACCEPTED",
    };
  }

  public async reconcileStatus(externalMessageId: string): Promise<NotificationReconciliationResult> {
    const statusUrl = process.env.WHATSAPP_STATUS_URL?.trim();
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    if (!statusUrl || !accessToken) {
      return { status: "PENDING", lastError: "WhatsApp status reconciliation URL not configured" };
    }
    // Meta Cloud API delivers statuses via webhooks; polling applies only when a proxy status URL is configured.
    const url = new URL(assertSafeGatewayUrl(statusUrl));
    url.searchParams.set("messageId", externalMessageId);
    const res = await fetch(url.toString(), {
      method: "GET",
      redirect: "error",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      return { status: "PENDING", lastError: `WhatsApp status HTTP ${res.status}` };
    }
    const data = (await res.json().catch(() => null)) as { status?: unknown; error?: unknown } | null;
    const raw = typeof data?.status === "string" ? data.status.toUpperCase() : "PENDING";
    if (raw === "DELIVERED" || raw === "READ") return { status: "DELIVERED" };
    if (raw === "SENT" || raw === "ACCEPTED") return { status: "SENT" };
    if (raw === "FAILED" || raw === "REJECTED") {
      return { status: "FAILED", lastError: sanitizeGatewayErrorCode(data?.error, raw) };
    }
    return { status: "PENDING" };
  }
}

export class CompositeNotificationProvider implements NotificationProvider {
  public readonly name = "COMPOSITE_NOTIFIER";
  public readonly isDemoStub = false;

  private readonly sms: NotificationProvider;
  private readonly whatsapp: NotificationProvider;
  private readonly fallback: NotificationProvider;

  constructor(deps?: {
    sms?: NotificationProvider;
    whatsapp?: NotificationProvider;
    fallback?: NotificationProvider;
  }) {
    this.sms = deps?.sms ?? new TraiDltSmsAdapter();
    this.whatsapp = deps?.whatsapp ?? new WhatsAppBusinessAdapter();
    this.fallback = deps?.fallback ?? new DemoNoOpNotificationProvider();
  }

  public async enqueue(msg: NotificationMessage): Promise<NotificationResult> {
    if (msg.channel === "SMS") {
      if (process.env.SMS_DLT_API_URL?.trim()) {
        return this.sms.enqueue(msg);
      }
      if (process.env.NODE_ENV === "production") {
        return {
          queued: false,
          provider: this.name,
          isDemoStub: false,
          providerStatus: "REJECTED",
          error: "SMS provider is not configured for production",
        };
      }
    }
    if (msg.channel === "WHATSAPP") {
      if (process.env.WHATSAPP_API_URL?.trim()) {
        return this.whatsapp.enqueue(msg);
      }
      if (process.env.NODE_ENV === "production") {
        return {
          queued: false,
          provider: this.name,
          isDemoStub: false,
          providerStatus: "REJECTED",
          error: "WhatsApp provider is not configured for production",
        };
      }
    }
    return this.fallback.enqueue(msg);
  }

  public async reconcileStatus(
    externalMessageId: string,
    channel?: NotificationChannel
  ): Promise<NotificationReconciliationResult> {
    if (channel === "SMS") {
      return this.sms.reconcileStatus
        ? this.sms.reconcileStatus(externalMessageId, "SMS")
        : { status: "PENDING", lastError: "SMS reconciliation adapter unavailable" };
    }
    if (channel === "WHATSAPP") {
      return this.whatsapp.reconcileStatus
        ? this.whatsapp.reconcileStatus(externalMessageId, "WHATSAPP")
        : { status: "PENDING", lastError: "WhatsApp reconciliation adapter unavailable" };
    }
    return { status: "PENDING", lastError: "Explicit channel required for status reconciliation" };
  }
}

export function getNotificationProvider(): NotificationProvider {
  if (isDemoExternalDispatchBlocked()) {
    return new DemoNoOpNotificationProvider();
  }
  const hasAnySmsOrWhatsAppConfig = [
    process.env.SMS_DLT_API_URL,
    process.env.SMS_DLT_STATUS_URL,
    process.env.SMS_DLT_API_KEY,
    process.env.SMS_DLT_ENTITY_ID,
    process.env.SMS_DLT_SENDER_ID,
    process.env.SMS_DLT_TEMPLATE_MAP_JSON,
    process.env.WHATSAPP_API_URL,
    process.env.WHATSAPP_STATUS_URL,
    process.env.WHATSAPP_ACCESS_TOKEN,
    process.env.WHATSAPP_PHONE_NUMBER_ID,
    process.env.WHATSAPP_TEMPLATE_MAP_JSON,
  ].some((v) => Boolean(v?.trim()));
  if (hasAnySmsOrWhatsAppConfig) {
    return new CompositeNotificationProvider();
  }
  if (process.env.NODE_ENV === "production") {
    if (process.env.ALLOW_DEMO_NOTIFICATIONS !== "true") {
      return new UnconfiguredProductionNotificationProvider();
    }
    console.warn(
      "[SECURITY_WARNING] ALLOW_DEMO_NOTIFICATIONS=true in production — patient notifications are routed to DEMO_NOOP."
    );
  }
  return new DemoNoOpNotificationProvider();
}
