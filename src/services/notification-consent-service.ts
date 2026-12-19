import type { Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { hashPhoneHmac } from "@/lib/otp-crypto";
import { normalizeCanonicalPhone } from "@/lib/patient-identity";
import { assertValidTenantContext, type TenantContext } from "@/lib/tenant";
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
  }
) {
  const validTenant = assertValidTenantContext(tenant);
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  const phoneHash = hashPhoneHmac(canonicalPhone);
  const now = new Date();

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

  if (existing) {
    return tx.notificationConsent.update({
      where: { id: existing.id },
      data: {
        optedIn: input.optedIn,
        consentSource: input.consentSource.trim().slice(0, 80),
        dltTemplateId: input.dltTemplateId ?? null,
        ...(input.optedIn ? { optedInAt: now } : { optedOutAt: now }),
      },
    });
  }

  return tx.notificationConsent.create({
    data: {
      organizationId: validTenant.organizationId,
      facilityId: validTenant.facilityId,
      phoneHash,
      channel: input.channel,
      optedIn: input.optedIn,
      consentSource: input.consentSource.trim().slice(0, 80),
      dltTemplateId: input.dltTemplateId ?? null,
      optedInAt: input.optedIn ? now : null,
      optedOutAt: input.optedIn ? null : now,
    },
  });
}

export async function recordNotificationConsent(
  tenant: TenantContext,
  input: {
    phone: string;
    channel: NotificationChannel;
    optedIn: boolean;
    consentSource: string;
    dltTemplateId?: string | null;
  }
) {
  const validTenant = assertValidTenantContext(tenant);
  return withTenantTransaction(validTenant, (tx) =>
    recordNotificationConsentInTx(tx, validTenant, input)
  );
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
