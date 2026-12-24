/**
 * Centralized synthetic demo-account guard (E3-A.1 / Track 3 P3 F-10.5).
 * Dynamic env key read prevents static compile-time replacement under Turbopack `next build`.
 */
const DEMO_FLAG_ENV_KEY = "NEXT_PUBLIC_ENABLE_DEMO_LOGIN";

export function isDemoEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return normalized.endsWith("@hims.demo") || normalized.endsWith(".hims.demo");
}

export function isDemoLoginBlockedInProd(email: string): boolean {
  return (
    process.env.NODE_ENV === "production" &&
    process.env[DEMO_FLAG_ENV_KEY] !== "true" &&
    isDemoEmail(email)
  );
}
