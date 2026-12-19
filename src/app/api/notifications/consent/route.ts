import type { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { requireTenantContext } from "@/lib/tenant";
import {
  getNotificationConsentStatusForPatient,
  recordNotificationConsent,
} from "@/services/notification-consent-service";
import { canonicalIndianMobileSchema, consentSourceSchema } from "@/validators/patient-access";

const patientIdSchema = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

const updateConsentSchema = z
  .object({
    phone: canonicalIndianMobileSchema,
    channel: z.enum(["SMS", "WHATSAPP"]),
    optedIn: z.boolean(),
    consentSource: consentSourceSchema.optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("patients:write");
    const tenant = requireTenantContext(actor);
    const rawPatientId = request.nextUrl.searchParams.get("patientId") ?? "";
    const patientId = patientIdSchema.parse(rawPatientId);
    const status = await getNotificationConsentStatusForPatient(tenant, patientId);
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
