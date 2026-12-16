/**
 * Sanitizes post-login redirect targets to prevent open redirects (CWE-601).
 * Only single-leading-slash relative application paths are permitted.
 */
export function getSafePostLoginPath(
  rawNext: string | null | undefined
): string {
  if (!rawNext) return "/dashboard";
  const trimmed = rawNext.trim();
  if (!/^\/(?![/\\])/.test(trimmed) || trimmed.includes("\\")) {
    return "/dashboard";
  }
  if (trimmed.startsWith("/api/")) {
    return "/dashboard";
  }
  return trimmed;
}
