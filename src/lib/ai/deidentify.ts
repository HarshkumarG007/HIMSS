import { createHash } from "node:crypto";
import { AppError } from "@/lib/errors";

/**
 * Pre-inference de-identification & MHCA 2017 exclusion gate.
 *
 * Guarantees that:
 *  1. Direct identifiers (Indian mobile numbers, emails, Aadhaar/ABHA-shaped
 *     12–14 digit IDs, UHIDs, PANs, PIN codes, and optionally supplied patient names)
 *     are redacted BEFORE text enters any local AI engine or persisted draft review.
 *  2. Mental-health psychotherapy notes or MH-flagged records are strictly rejected
 *     (`AI_MHCA_EXCLUSION`) so confidential MHCA 2017 notes never enter AI context.
 *  3. Only SHA-256 hash + redaction counts are persisted for audit traceability.
 *
 * LIMITATION: Regex/token de-identification is best-effort and CANNOT guarantee
 * zero residual indirect identifiers inside free text. Always use synthetic data
 * in this demonstration prototype.
 */

export interface DeidentifyResult {
  sanitizedText: string;
  redactionCount: number;
  redactionCategories: Record<string, number>;
  inputSha256: string;
  disclaimer: string;
}

const MENTAL_HEALTH_REFUSAL_PATTERN =
  /\b(?:mental\s*health\s*note|psychotherapy\s*session|mhca\s*2017|confidential\s*psychiatric\s*note|therapy\s*process\s*note|psychiatry|psychiatric|psychotherapy)\b/i;

export function isMentalHealthExcludedText(text: string | null | undefined): boolean {
  if (!text) return false;
  return MENTAL_HEALTH_REFUSAL_PATTERN.test(text);
}

export const AI_DEID_DISCLAIMER =
  "Automated regex de-identification is best-effort ONLY and not HIPAA Safe Harbor / DPDP anonymization certified. Do not submit real patient identifiers.";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function assertNotMentalHealthContent(input: {
  sourceCategory?: string | null;
  text?: string;
}): void {
  const cat = (input.sourceCategory ?? "").toUpperCase();
  if (cat.includes("MENTAL_HEALTH") || cat.includes("PSYCHOTHERAPY") || cat === "MH_NOTE") {
    throw new AppError(
      403,
      "AI_MHCA_EXCLUSION",
      "Mental health psychotherapy notes are strictly excluded from AI processing under MHCA 2017 isolation policy."
    );
  }
  if (input.text && MENTAL_HEALTH_REFUSAL_PATTERN.test(input.text)) {
    throw new AppError(
      403,
      "AI_MHCA_EXCLUSION",
      "Input appears to reference a confidential mental-health psychotherapy note and is blocked from AI processing."
    );
  }
}

export function deidentifyForAi(
  rawText: string,
  options?: { patientName?: string | null; sourceCategory?: string | null }
): DeidentifyResult {
  assertNotMentalHealthContent({
    sourceCategory: options?.sourceCategory,
    text: rawText,
  });

  const inputSha256 = createHash("sha256").update(rawText, "utf8").digest("hex");
  let sanitized = rawText.normalize("NFKC");
  const categories: Record<string, number> = {};

  const apply = (category: string, pattern: RegExp, replacement: string) => {
    sanitized = sanitized.replace(pattern, () => {
      categories[category] = (categories[category] ?? 0) + 1;
      return replacement;
    });
  };

  // Explicit patient name tokens (minimum 3 chars to avoid mangling clinical abbreviations)
  if (options?.patientName) {
    const trimmed = options.patientName.trim();
    if (trimmed.length >= 3) {
      apply("patientName", new RegExp(escapeRegExp(trimmed), "gi"), "[PATIENT_NAME]");
      for (const part of trimmed.split(/\s+/)) {
        if (part.length >= 4) {
          apply("patientNamePart", new RegExp(`\\b${escapeRegExp(part)}\\b`, "gi"), "[NAME]");
        }
      }
    }
  }

  // Emails
  apply("email", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]");
  // UHID / hospital MRN patterns (e.g. HMS-2026-000123, UHID-12345, HOSP-MAIN-001)
  apply("uhid", /\b(?:HMS|UHID|MRN)[-_][A-Z0-9-]{3,24}\b/gi, "[UHID]");
  // ABHA / Aadhaar-shaped 12–14 digit identifiers (spaced, hyphenated, or contiguous)
  apply("nationalId", /\b(?:\d{2}[- ]\d{4}[- ]\d{4}[- ]\d{4}|\d{4}[- ]\d{4}[- ]\d{4}|\d{12,14})\b/g, "[ID_REDACTED]");
  // PAN-shaped Indian tax ID
  apply("pan", /\b[A-Z]{5}\d{4}[A-Z]\b/g, "[PAN_REDACTED]");
  // Indian mobile / phone numbers (+91 optional, 10 digits starting 6-9)
  apply("phone", /(?:\+91[- ]?)?\b[6-9]\d{4}[- ]?\d{5}\b/g, "[PHONE]");
  // Explicit DOB labels
  apply("dob", /\b(?:DOB|D\.O\.B\.?|born)\s*[:=-]?\s*\d{1,4}[-/]\d{1,2}[-/]\d{1,4}\b/gi, "DOB: [DATE_REDACTED]");
  // Indian 6-digit PIN codes prefixed by pin/pincode
  apply("pinCode", /\b(?:pin(?:\s*code)?)\s*[:=-]?\s*[1-9]\d{5}\b/gi, "PIN: [PIN_REDACTED]");

  const redactionCount = Object.values(categories).reduce((acc, n) => acc + n, 0);

  return {
    sanitizedText: sanitized,
    redactionCount,
    redactionCategories: categories,
    inputSha256,
    disclaimer: AI_DEID_DISCLAIMER,
  };
}
