/**
 * Zero-cost deterministic starter terminology lookup (non-copyrighted core codes).
 * NOT a complete licensed ICD-11, SNOMED CT, LOINC, or RxNorm distribution.
 */

export interface ClinicalCodeEntry {
  system: "ICD-10/11-STARTER" | "LOINC-STARTER" | "INN-GENERIC-STARTER";
  code: string;
  display: string;
  category: string;
}

const DIAGNOSIS_CODES: readonly ClinicalCodeEntry[] = [
  { system: "ICD-10/11-STARTER", code: "J06.9", display: "Acute upper respiratory infection, unspecified", category: "Respiratory" },
  { system: "ICD-10/11-STARTER", code: "I10", display: "Essential (primary) hypertension", category: "Cardiovascular" },
  { system: "ICD-10/11-STARTER", code: "E11.9", display: "Type 2 diabetes mellitus without complications", category: "Endocrine" },
  { system: "ICD-10/11-STARTER", code: "A09", display: "Infectious gastroenteritis and colitis, unspecified", category: "GI / Infectious" },
  { system: "ICD-10/11-STARTER", code: "A90", display: "Dengue fever (notifiable surveillance candidate)", category: "IDSP / Infectious" },
  { system: "ICD-10/11-STARTER", code: "B54", display: "Unspecified malaria (notifiable surveillance candidate)", category: "IDSP / Infectious" },
  { system: "ICD-10/11-STARTER", code: "A15.0", display: "Tuberculosis of lung (notifiable surveillance candidate)", category: "IDSP / Infectious" },
  { system: "ICD-10/11-STARTER", code: "J18.9", display: "Pneumonia, unspecified organism", category: "Respiratory" },
  { system: "ICD-10/11-STARTER", code: "N39.0", display: "Urinary tract infection, site not specified", category: "Renal" },
  { system: "ICD-10/11-STARTER", code: "R50.9", display: "Fever, unspecified", category: "General" },
  { system: "ICD-10/11-STARTER", code: "K29.7", display: "Gastritis, unspecified", category: "GI" },
  { system: "ICD-10/11-STARTER", code: "M54.5", display: "Low back pain", category: "Musculoskeletal" },
];

const LAB_CODES: readonly ClinicalCodeEntry[] = [
  { system: "LOINC-STARTER", code: "718-7", display: "Hemoglobin [Mass/volume] in Blood", category: "Hematology" },
  { system: "LOINC-STARTER", code: "6690-2", display: "Leukocytes (WBC) [#/volume] in Blood", category: "Hematology" },
  { system: "LOINC-STARTER", code: "777-3", display: "Platelets [#/volume] in Blood", category: "Hematology" },
  { system: "LOINC-STARTER", code: "1558-6", display: "Fasting glucose [Mass/volume] in Serum/Plasma", category: "Biochemistry" },
  { system: "LOINC-STARTER", code: "4548-4", display: "Hemoglobin A1c/Hemoglobin.total in Blood", category: "Biochemistry" },
  { system: "LOINC-STARTER", code: "2160-0", display: "Creatinine [Mass/volume] in Serum/Plasma", category: "Renal" },
  { system: "LOINC-STARTER", code: "2951-2", display: "Sodium [Moles/volume] in Serum/Plasma", category: "Electrolytes" },
  { system: "LOINC-STARTER", code: "2823-3", display: "Potassium [Moles/volume] in Serum/Plasma", category: "Electrolytes" },
  { system: "LOINC-STARTER", code: "1742-6", display: "ALT (SGPT) [Enzymatic activity/volume]", category: "Liver" },
  { system: "LOINC-STARTER", code: "24356-8", display: "Urinalysis complete panel", category: "Microbiology/UA" },
];

const DRUG_CODES: readonly ClinicalCodeEntry[] = [
  { system: "INN-GENERIC-STARTER", code: "INN-PCM-500", display: "Paracetamol (Acetaminophen) 500 mg Tablet", category: "Analgesic/Antipyretic" },
  { system: "INN-GENERIC-STARTER", code: "INN-AMX-500", display: "Amoxicillin 500 mg Capsule", category: "Antibiotic (Schedule H)" },
  { system: "INN-GENERIC-STARTER", code: "INN-MET-500", display: "Metformin 500 mg Tablet", category: "Antidiabetic (Schedule H)" },
  { system: "INN-GENERIC-STARTER", code: "INN-AML-5", display: "Amlodipine 5 mg Tablet", category: "Antihypertensive (Schedule H)" },
  { system: "INN-GENERIC-STARTER", code: "INN-AZI-500", display: "Azithromycin 500 mg Tablet", category: "Antibiotic (Schedule H)" },
  { system: "INN-GENERIC-STARTER", code: "INN-PAN-40", display: "Pantoprazole 40 mg Tablet", category: "PPI (Schedule H)" },
  { system: "INN-GENERIC-STARTER", code: "INN-ORS-1", display: "Oral Rehydration Salts (WHO formula) Sachet", category: "Electrolyte" },
  { system: "INN-GENERIC-STARTER", code: "INN-CET-10", display: "Cetirizine 10 mg Tablet", category: "Antihistamine" },
  { system: "INN-GENERIC-STARTER", code: "INN-IBU-400", display: "Ibuprofen 400 mg Tablet", category: "NSAID" },
  { system: "INN-GENERIC-STARTER", code: "INN-INS-REG", display: "Human Regular Insulin 40 IU/mL Vial", category: "Insulin (Schedule H)" },
];

export type ClinicalCodeKind = "diagnosis" | "lab" | "drug";

export function searchClinicalCodes(
  kind: ClinicalCodeKind,
  query: string,
  limit = 20
): ClinicalCodeEntry[] {
  const pool = kind === "diagnosis" ? DIAGNOSIS_CODES : kind === "lab" ? LAB_CODES : DRUG_CODES;
  const q = query.trim().toLowerCase();
  const safeLimit = Math.min(Math.max(1, limit), 50);
  if (!q) return pool.slice(0, safeLimit);
  return pool
    .filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.display.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    )
    .slice(0, safeLimit);
}
