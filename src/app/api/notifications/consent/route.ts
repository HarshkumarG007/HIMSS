import type { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { requireTenantContext } from "@/lib/tenant";
import {
  getNotificationConsentStatus,
  recordNotificationConsent,
} from "@/services/notification-consent-service";

const phoneSchema = z
  .string()
  .trim()
  .regex(/^[+0-9()\-\s]{7,20}$/, "Enter a valid mobile number")
  .refine((v) => v.replace(/\D/g, "").length >= 10, "Enter at least 10 digits");

const updateConsentSchema = z
  .object({
    phone: phoneSchema,
    channel: z.enum(["SMS", "WHATSAPP"]),
    optedIn: z.boolean(),
    consentSource: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("patients:write");
    const tenant = requireTenantContext(actor);
    const rawPhone = request.nextUrl.searchParams.get("phone") ?? "";
    const phone = phoneSchema.parse(rawPhone);
    const status = await getNotificationConsentStatus(tenant, phone);
    return ok({ consent: status });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("patients:write");
    const tenant = requireTenantContext(actor);
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = updateConsentSchema.parse(body);
    const saved = await recordNotificationConsent(tenant, {
      phone: input.phone,
      channel: input.channel,
      optedIn: input.optedIn,
      consentSource:
        input.consentSource ?? (input.optedIn ? "RECEPTION_OPT_IN" : "RECEPTION_OPT_OUT"),
      actorUserId: actor.id,
    });
    return ok({
      consent: {
        id: saved.id,
        channel: saved.channel,
        optedIn: saved.optedIn,
        consentSource: saved.consentSource,
        optedInAt: saved.optedInAt?.toISOString() ?? null,
        optedOutAt: saved.optedOutAt?.toISOString() ?? null,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
