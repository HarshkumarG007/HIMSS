/**
 * Canonical patient name and Indian mobile normalization utilities.
 * Note: (canonicalName, canonicalPhone) identifies probable duplicates for review,
 * while permitting legitimately distinct family members sharing one mobile number.
 */
export function normalizeCanonicalPhone(phone: string): string {
  const digits = phone.normalize("NFKC").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits;
}

export function normalizeCanonicalName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}
