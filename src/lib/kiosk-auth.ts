import type { NextRequest } from "next/server";
import { prisma } from "./prisma";
import { unauthorized } from "./errors";
import { hashOpaqueToken } from "./queue-policy";

export interface AuthenticatedKioskDevice {
  id: string;
  organizationId: string;
  facilityId: string;
  departmentId: string | null;
  deviceCode: string;
  label: string;
}

export const KIOSK_TOKEN_HEADER = "x-kiosk-token";

/**
 * Authenticates an on-site tablet strictly via its revocable SHA-256-hashed KioskDevice token.
 * Zero staff cookies are read or trusted. Fails closed on missing, unknown, inactive, or revoked tokens.
 */
export async function requireKioskDevice(
  request: NextRequest
): Promise<AuthenticatedKioskDevice> {
  const rawToken = request.headers.get(KIOSK_TOKEN_HEADER)?.trim();
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    throw unauthorized("Valid kiosk device token required");
  }
  const tokenHash = hashOpaqueToken(rawToken);
  const rows = await prisma.$queryRaw<
    Array<{
      kiosk_device_id: string;
      organization_id: string;
      facility_id: string;
      department_id: string | null;
      device_code: string;
      label: string;
    }>
  >`SELECT * FROM public.resolve_kiosk_device(${tokenHash})`;

  const row = rows[0];
  if (!row) {
    throw unauthorized("Kiosk device token is invalid or revoked");
  }
  return {
    id: row.kiosk_device_id,
    organizationId: row.organization_id,
    facilityId: row.facility_id,
    departmentId: row.department_id,
    deviceCode: row.device_code,
    label: row.label,
  };
}
