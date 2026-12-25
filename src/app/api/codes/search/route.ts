import type { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { searchClinicalCodes, type ClinicalCodeKind } from "@/lib/clinical-codes";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireAuth();
    const typeParam = request.nextUrl.searchParams.get("type") ?? "diagnosis";
    const kind: ClinicalCodeKind =
      typeParam === "lab" || typeParam === "drug" ? typeParam : "diagnosis";
    const q = request.nextUrl.searchParams.get("q") ?? "";
    return ok({
      kind,
      disclaimer: "Starter zero-cost code subset — NOT a complete licensed ICD-11, SNOMED CT, LOINC, or RxNorm distribution.",
      results: searchClinicalCodes(kind, q),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
