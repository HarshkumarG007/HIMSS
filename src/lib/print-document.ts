import { createHash } from "node:crypto";

/**
 * Pure Helpers for Immutable Printable Clinical & Billing Snapshots (Slice 2).
 *
 * SECURITY & INTEGRITY INVARIANTS:
 *  - Zero floating-point currency math: CGST/SGST split stays strictly integer paise.
 *  - Deterministic SHA-256 snapshot digest binds the exact issued document plus every
 *    appended amendment or payment/refund ledger row so any change alters the digest.
 *  - Explicit disclaimers prevent draft/non-fiscal bills or deterministic clinical
 *    screens from masquerading as statutory GST invoices or automated diagnoses.
 */

export const PRINT_CLINICAL_DISCLAIMER =
  "Immutable clinical record snapshot generated for authorized care delivery only. Deterministic safety screens are NOT a comprehensive drug-interaction database. Final clinical judgment belongs solely to the licensed practitioner.";

export const PRINT_NON_FISCAL_BILL_NOTICE =
  "DRAFT / NON-FISCAL PRINT VIEW — Configure legal entity name, registered address, HSN/SAC codes, and facility GSTIN before issuing statutory GST tax invoices.";

export const PRINT_CONSENT_NOTICE =
  "CareConsent record is distinct from NotificationConsent. Only the SHA-256 hash of the disclosed consent text is persisted for privacy minimization; verify exact signed form wording against the hash below.";

function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function computeDocumentSnapshotDigest(
  docType: "CONSULTATION" | "BILL" | "DISCHARGE" | "CARE_CONSENT",
  payload: unknown
): string {
  const canonical = JSON.stringify({
    schema: "himss-print-v1",
    docType,
    payload: canonicalize(payload),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export interface GstSplitPaise {
  taxPaise: number;
  taxRateBps: number;
  cgstPaise: number;
  sgstPaise: number;
  cgstRateLabel: string;
  sgstRateLabel: string;
}

export function splitTaxPaise(taxPaise: number, taxRateBps: number): GstSplitPaise {
  const safeTax = Number.isInteger(taxPaise) && taxPaise > 0 ? taxPaise : 0;
  const safeBps = Number.isInteger(taxRateBps) && taxRateBps > 0 ? taxRateBps : 0;
  const cgstPaise = Math.floor(safeTax / 2);
  const sgstPaise = safeTax - cgstPaise;
  const halfRate = (safeBps / 200).toFixed(2).replace(/\.00$/, "");
  return {
    taxPaise: safeTax,
    taxRateBps: safeBps,
    cgstPaise,
    sgstPaise,
    cgstRateLabel: `${halfRate}%`,
    sgstRateLabel: `${halfRate}%`,
  };
}
