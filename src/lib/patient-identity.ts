/**
 * Canonical patient name and Indian mobile normalization utilities.
 * Note: (canonicalName, canonicalPhone) identifies probable duplicates for review,
 * while permitting legitimately distinct family members sharing one mobile number.
 */
export function normalizeCanonicalPhone(phone: string): string {
  let digits = phone.normalize("NFKC").replace(/\D/g, "");
  // Strip international exit/country-code and trunk-prefix variations for Indian 10-digit mobiles (E-M03).
  if (digits.length === 15 && digits.startsWith("00910")) {
    digits = digits.slice(5);
  } else if (digits.length === 14 && (digits.startsWith("0910") || digits.startsWith("9100"))) {
    digits = digits.slice(4);
  } else if (digits.length === 14 && digits.startsWith("0091")) {
    digits = digits.slice(4);
  } else if (digits.length === 13 && (digits.startsWith("091") || digits.startsWith("910"))) {
    digits = digits.slice(3);
  } else if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length > 10 && digits.startsWith("0")) {
    const stripped = digits.replace(/^0+/, "");
    if (stripped.length === 10) digits = stripped;
  }
  return digits;
}

export function normalizeCanonicalName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}
