/**
 * Pure deterministic helpers for Slice 16B-1 & 16B-2:
 *  - Integer-paise treatment cost estimation (zero floating-point currency math)
 *  - Informational government-scheme pre-screening (NEVER confirms eligibility)
 *  - Generic-ingredient medicine availability & MRP comparison (NEVER auto-substitutes)
 */

export const AFFORDABILITY_DISCLAIMER =
  "Informational estimate ONLY — NOT a binding hospital quote, tax invoice, government eligibility verification, or guarantee of financial assistance.";

export const GENERIC_FINDER_DISCLAIMER =
  "Displays hospital pharmacy stock and MRP provenance for pharmacist/clinician review ONLY. Never automatically substitute a prescribed medication without licensed pharmacist & prescriber authorization.";

export interface EstimateLineItemInput {
  label: string;
  quantity: number;
  unitPricePaise: number;
  gstRateBps: number;
}

export interface ComputedEstimateLine {
  label: string;
  quantity: number;
  unitPricePaise: number;
  gstRateBps: number;
  subtotalPaise: number;
  gstPaise: number;
  totalPaise: number;
}

export function computeIntegerPaiseEstimate(items: readonly EstimateLineItemInput[]): {
  lines: ComputedEstimateLine[];
  subtotalPaise: number;
  gstPaise: number;
  totalPaise: number;
} {
  let subtotalPaise = 0;
  let gstPaise = 0;
  const MAX_INT4 = 2_147_483_647;

  const lines: ComputedEstimateLine[] = items.map((item) => {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error("Quantity must be a positive integer.");
    }
    if (!Number.isInteger(item.unitPricePaise) || item.unitPricePaise < 0) {
      throw new Error("unitPricePaise must be a non-negative integer.");
    }
    if (!Number.isInteger(item.gstRateBps) || item.gstRateBps < 0 || item.gstRateBps > 2800) {
      throw new Error("gstRateBps must be an integer between 0 and 2800.");
    }
    const lineSub = item.quantity * item.unitPricePaise;
    const lineGst = Math.round((lineSub * item.gstRateBps) / 10_000);
    const lineTot = lineSub + lineGst;
    if (!Number.isSafeInteger(lineTot) || lineTot > MAX_INT4) {
      throw new Error("Estimate line item exceeds supported INT4 paise bounds.");
    }
    subtotalPaise += lineSub;
    gstPaise += lineGst;
    return {
      label: item.label.trim(),
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      gstRateBps: item.gstRateBps,
      subtotalPaise: lineSub,
      gstPaise: lineGst,
      totalPaise: lineTot,
    };
  });

  const totalPaise = subtotalPaise + gstPaise;
  if (!Number.isSafeInteger(totalPaise) || totalPaise > MAX_INT4) {
    throw new Error("Total estimate exceeds supported INT4 paise bounds.");
  }
  return { lines, subtotalPaise, gstPaise, totalPaise };
}

export interface InformationalSchemeScreenInput {
  hasRationOrBplCard: boolean;
  estimatedAnnualIncomePaise?: number | null;
  requiresInpatientCare: boolean;
  stateName?: string | null;
}

export interface SchemeScreenCandidate {
  schemeCode: string;
  schemeName: string;
  verificationStatus: "EXTERNAL_VERIFICATION_REQUIRED";
  officialEligibilityConfirmed: false;
  officialPortalUrl: string;
  sourceNote: string;
  rationale: string;
  screenedAt: string;
}

export function screenInformationalSchemes(
  input: InformationalSchemeScreenInput,
  now: Date = new Date()
): { candidates: SchemeScreenCandidate[]; disclaimer: string } {
  const screenedAt = now.toISOString();
  const candidates: SchemeScreenCandidate[] = [];

  if (input.hasRationOrBplCard || input.requiresInpatientCare) {
    candidates.push({
      schemeCode: "AB-PMJAY",
      schemeName: "Ayushman Bharat — PM-JAY (Informational Check)",
      verificationStatus: "EXTERNAL_VERIFICATION_REQUIRED",
      officialEligibilityConfirmed: false,
      officialPortalUrl: "https://beneficiary.nha.gov.in/",
      sourceNote: "HospitalOS static informational screen — ZERO live NHA API connection.",
      rationale: input.hasRationOrBplCard
        ? "Applicant indicated ration/BPL documentation; official SECC/AB-PMJAY lookup is required at the NHA portal or Ayushman Mitra desk."
        : "Inpatient care indicated; verify whether household is covered under PM-JAY or State Health Agency schemes.",
      screenedAt,
    });
  }

  candidates.push({
    schemeCode: "HOSPITAL_CHARITY",
    schemeName: "Hospital Charitable / Subsidized Care Desk",
    verificationStatus: "EXTERNAL_VERIFICATION_REQUIRED",
    officialEligibilityConfirmed: false,
    officialPortalUrl: "https://beneficiary.nha.gov.in/",
    sourceNote: "Requires hospital social-worker assessment and approved trust/charity policy.",
    rationale:
      input.estimatedAnnualIncomePaise != null && input.estimatedAnnualIncomePaise <= 25_000_000
        ? "Self-reported annual income <= INR 2,50,000; refer to social worker for documented means review."
        : "Available for discretionary hardship review by the hospital social-work committee.",
    screenedAt,
  });

  if (input.stateName && input.stateName.trim().length > 0) {
    candidates.push({
      schemeCode: "STATE_HEALTH_SCHEME",
      schemeName: `State Health Insurance / Scheme (${input.stateName.trim()})`,
      verificationStatus: "EXTERNAL_VERIFICATION_REQUIRED",
      officialEligibilityConfirmed: false,
      officialPortalUrl: "https://beneficiary.nha.gov.in/",
      sourceNote: "State-specific scheme rules vary; verify through State Health Agency portal.",
      rationale: "Confirm empanelment and household eligibility directly with the State Health Agency.",
      screenedAt,
    });
  }

  return { candidates, disclaimer: AFFORDABILITY_DISCLAIMER };
}

export interface GenericStockRow {
  medicationId: string;
  code: string;
  genericName: string;
  brandName: string | null;
  dosageForm: string;
  strength: string;
  catalogMrpPaise: number;
  lowestAvailableBatchMrpPaise: number | null;
  onHandQty: number;
  lastUpdatedAt: Date;
}

export interface GenericAvailabilityResult {
  medicationId: string;
  code: string;
  genericName: string;
  brandName: string | null;
  dosageForm: string;
  strength: string;
  mrpPaise: number;
  mrpProvenance: "ACTIVE_BATCH_MIN_MRP" | "CATALOG_LIST_MRP";
  onHandQty: number;
  inStock: boolean;
  stockFreshnessAt: string;
  stockAgeMinutes: number;
  autoSubstitutionAllowed: false;
  pharmacistReviewRequired: true;
}

export function buildGenericAffordabilityList(
  rows: readonly GenericStockRow[],
  now: Date = new Date()
): { items: GenericAvailabilityResult[]; disclaimer: string } {
  const items: GenericAvailabilityResult[] = rows
    .map((r) => {
      const hasBatchMrp = r.lowestAvailableBatchMrpPaise !== null && r.onHandQty > 0;
      const ageMin = Math.max(0, Math.round((now.getTime() - r.lastUpdatedAt.getTime()) / 60_000));
      return {
        medicationId: r.medicationId,
        code: r.code,
        genericName: r.genericName,
        brandName: r.brandName,
        dosageForm: r.dosageForm,
        strength: r.strength,
        mrpPaise: hasBatchMrp ? r.lowestAvailableBatchMrpPaise! : r.catalogMrpPaise,
        mrpProvenance: (hasBatchMrp ? "ACTIVE_BATCH_MIN_MRP" : "CATALOG_LIST_MRP") as
          | "ACTIVE_BATCH_MIN_MRP"
          | "CATALOG_LIST_MRP",
        onHandQty: r.onHandQty,
        inStock: r.onHandQty > 0,
        stockFreshnessAt: r.lastUpdatedAt.toISOString(),
        stockAgeMinutes: ageMin,
        autoSubstitutionAllowed: false as const,
        pharmacistReviewRequired: true as const,
      };
    })
    .sort((a, b) => Number(b.inStock) - Number(a.inStock) || a.mrpPaise - b.mrpPaise);

  return { items, disclaimer: GENERIC_FINDER_DISCLAIMER };
}
