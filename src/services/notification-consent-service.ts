import type { Prisma } from "@/generated/prisma/client";
import { notFound } from "@/lib/errors";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { hashPhoneHmac, maskPhoneNumber } from "@/lib/otp-crypto";
import { normalizeCanonicalPhone } from "@/lib/patient-identity";
import { assertValidTenantContext, type TenantContext } from "@/lib/tenant";
import { consentSourceSchema } from "@/validators/patient-access";
import type { NotificationChannel, NotificationMessage, NotificationProvider, NotificationResult } from "@/lib/notification-provider";

export async function recordNotificationConsentInTx(
  tx: Prisma.TransactionClient,
  tenant: TenantContext,
  input: {
    phone: string;
    channel: NotificationChannel;
    optedIn: boolean;
    consentSource: string;
    dltTemplateId?: string | null;
    actorUserId?: string | null;
  }
) {
  const validTenant = assertValidTenantContext(tenant);
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  const phoneHash = hashPhoneHmac(canonicalPhone);
  const now = new Date();
  const cleanSource = consentSourceSchema.parse(input.consentSource);

  const existing = await tx.notificationConsent.findUnique({
    where: {
      facilityId_phoneHash_channel: {
        facilityId: validTenant.facilityId,
        phoneHash,
        channel: input.channel,
      },
    },
    select: { id: true },
  });

  const saved = existing
    ? await tx.notificationConsent.update({
        where: { id: existing.id },
        data: {
          optedIn: input.optedIn,
          consentSource: cleanSource,
          dltTemplateId: input.dltTemplateId ?? null,
          ...(input.optedIn ? { optedInAt: now } : { optedOutAt: now }),
        },
      })
    : await tx.notificationConsent.create({
        data: {
          organizationId: validTenant.organizationId,
          facilityId: validTenant.facilityId,
          phoneHash,
          channel: input.channel,
          optedIn: input.optedIn,
          consentSource: cleanSource,
          dltTemplateId: input.dltTemplateId ?? null,
          optedInAt: input.optedIn ? now : null,
          optedOutAt: input.optedIn ? null : now,
        },
      });

  // E-L05: Audit every consent opt-in / withdrawal with domain-separated HMAC (zero raw phone PII).
  await tx.auditLog.create({
    data: {
      organizationId: validTenant.organizationId,
      facilityId: validTenant.facilityId,
      actorUserId: input.actorUserId ?? null,
      action: input.optedIn ? "NOTIFICATION_CONSENT_OPTED_IN" : "NOTIFICATION_CONSENT_OPTED_OUT",
      entityType: "NotificationConsent",
      entityId: saved.id,
      details: {
        channel: input.channel,
        optedIn: input.optedIn,
        consentSource: cleanSource,
        dltTemplateId: input.dltTemplateId ?? null,
        phoneHash: hashPhoneHmac(canonicalPhone, "audit_consent_phone"),
      },
    },
  });

  return saved;
}

export async function recordNotificationConsent(
  tenant: TenantContext,
  input: {
    phone: string;
    channel: NotificationChannel;
    optedIn: boolean;
    consentSource: string;
    dltTemplateId?: string | null;
    actorUserId?: string | null;
  }
) {
  const validTenant = assertValidTenantContext(tenant);
  return withTenantTransaction(validTenant, (tx) =>
    recordNotificationConsentInTx(tx, validTenant, input)
  );
}

export async function getNotificationConsentStatus(
  tenant: TenantContext,
  phone: string
) {
  const validTenant = assertValidTenantContext(tenant);
  const canonicalPhone = normalizeCanonicalPhone(phone);
  const phoneHash = hashPhoneHmac(canonicalPhone);

  const rows = await withTenantRead(validTenant, (tx) =>
    tx.notificationConsent.findMany({
      where: {
        organizationId: validTenant.organizationId,
        facilityId: validTenant.facilityId,
        phoneHash,
      },
      select: {
        channel: true,
        optedIn: true,
        consentSource: true,
        optedInAt: true,
        optedOutAt: true,
      },
    })
  );

  const byChannel = new Map(rows.map((r) => [r.channel, r]));
  const pick = (channel: "SMS" | "WHATSAPP") => {
    const r = byChannel.get(channel);
    return r
      ? {
          optedIn: r.optedIn,
          consentSource: r.consentSource,
          optedInAt: r.optedInAt?.toISOString() ?? null,
          optedOutAt: r.optedOutAt?.toISOString() ?? null,
        }
      : { optedIn: false, consentSource: null, optedInAt: null, optedOutAt: null };
  };

  return {
    recipientMasked: maskPhoneNumber(canonicalPhone),
    SMS: pick("SMS"),
    WHATSAPP: pick("WHATSAPP"),
  };
}

export async function getNotificationConsentStatusForPatient(
  tenant: TenantContext,
  patientId: string
) {
  const validTenant = assertValidTenantContext(tenant);
  const patient = await withTenantRead(validTenant, (tx) =>
    tx.patient.findFirst({
      where: {
        id: patientId,
        organizationId: validTenant.organizationId,
        facilityId: validTenant.facilityId,
      },
      select: { id: true, phone: true },
    })
  );
  if (!patient) {
    throw notFound("Patient not found in active facility");
  }
  const status = await getNotificationConsentStatus(validTenant, patient.phone);
  return { patientId: patient.id, ...status };
}

export async function hasActiveNotificationConsent(
  tenant: TenantContext,
  phoneOrHash: { phone?: string; phoneHash?: string },
  channel: NotificationChannel
): Promise<boolean> {
  if (channel === "IN_APP") return true;
  const validTenant = assertValidTenantContext(tenant);
  const phoneHash = phoneOrHash.phoneHash
    ? phoneOrHash.phoneHash
    : hashPhoneHmac(normalizeCanonicalPhone(phoneOrHash.phone ?? ""));

  const row = await withTenantRead(validTenant, (tx) =>
    tx.notificationConsent.findUnique({
      where: {
        facilityId_phoneHash_channel: {
          facilityId: validTenant.facilityId,
          phoneHash,
          channel,
        },
      },
      select: { optedIn: true },
    })
  );
  return row?.optedIn === true;
}

/**
 * Enforces explicit NotificationConsent opt-in / opt-out strictly before calling
 * any external SMS/WhatsApp provider adapter. Opt-out prevents any network dispatch.
 */
export async function enqueueWithConsent(
  tenant: TenantContext,
  provider: NotificationProvider,
  msg: NotificationMessage
): Promise<NotificationResult> {
  if (msg.channel === "SMS" || msg.channel === "WHATSAPP") {
    if (!msg.recipientPhone) {
      return {
        queued: false,
        provider: provider.name,
        isDemoStub: provider.isDemoStub,
        providerStatus: "CONSENT_REQUIRED",
        error: "Recipient phone required for consent-checked external delivery",
      };
    }
    const consented = await hasActiveNotificationConsent(
      tenant,
      { phone: msg.recipientPhone },
      msg.channel
    );
    if (!consented) {
      return {
        queued: false,
        provider: provider.name,
        isDemoStub: provider.isDemoStub,
        providerStatus: "CONSENT_REQUIRED",
        error: `No active ${msg.channel} consent for recipient`,
      };
    }
  }
  return provider.enqueue(msg);
}
