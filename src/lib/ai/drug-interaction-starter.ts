/**
 * Non-copyrighted, educational starter drug-class pairwise caution checker.
 *
 * CRITICAL DISCLAIMER:
 *  - Covers ONLY a tiny illustrative subset of well-known pharmacological class cautions.
 *  - NOT a licensed comprehensive drug-drug interaction (DDI) database (such as
 *    Lexicomp, UpToDate, First Databank, or Micromedex).
 *  - Absence of an alert does NOT mean a combination is safe!
 */

export const STARTER_DDI_DISCLAIMER =
  "Educational starter subset ONLY (~7 pairwise class checks) — NOT a comprehensive licensed drug-interaction database. Absence of alerts does NOT confirm safety.";

interface StarterClassRule {
  id: string;
  classA: readonly string[];
  classB: readonly string[];
  labelA: string;
  labelB: string;
  severity: "CRITICAL" | "WARNING";
  rationale: string;
}

const STARTER_RULES: readonly StarterClassRule[] = [
  {
    id: "DDI_WARFARIN_NSAID",
    classA: ["warfarin", "acenocoumarol", "nicoumalone"],
    classB: ["ibuprofen", "diclofenac", "naproxen", "aspirin", "ketorolac", "aceclofenac", "mefenamic", "piroxicam"],
    labelA: "Vitamin K Antagonist",
    labelB: "NSAID",
    severity: "CRITICAL",
    rationale: "Combined GI/systemic bleeding risk; verify INR and alternative analgesia with licensed clinician/pharmacist.",
  },
  {
    id: "DDI_DUAL_NSAID",
    classA: ["ibuprofen", "diclofenac", "naproxen", "ketorolac", "aceclofenac", "mefenamic", "piroxicam"],
    classB: ["ibuprofen", "diclofenac", "naproxen", "ketorolac", "aceclofenac", "mefenamic", "piroxicam"],
    labelA: "NSAID",
    labelB: "NSAID",
    severity: "WARNING",
    rationale: "Potential duplicate NSAID therapy increasing GI, renal, and cardiovascular adverse-effect risk.",
  },
  {
    id: "DDI_ACE_ARB_NSAID",
    classA: ["enalapril", "ramipril", "lisinopril", "telmisartan", "losartan", "valsartan", "olmesartan"],
    classB: ["ibuprofen", "diclofenac", "naproxen", "ketorolac", "aceclofenac", "mefenamic", "piroxicam"],
    labelA: "ACEi / ARB",
    labelB: "NSAID",
    severity: "WARNING",
    rationale: "May attenuate antihypertensive effect and elevate acute kidney injury risk, especially if volume-depleted.",
  },
  {
    id: "DDI_ACE_ARB_K_SPARING",
    classA: ["enalapril", "ramipril", "lisinopril", "telmisartan", "losartan", "valsartan"],
    classB: ["spironolactone", "eplerenone", "amiloride", "potassium chloride"],
    labelA: "ACEi / ARB",
    labelB: "Potassium-Sparing / K+ Supplement",
    severity: "CRITICAL",
    rationale: "Elevated hyperkalemia risk; review serum potassium and renal function monitoring.",
  },
  {
    id: "DDI_METFORMIN_CONTRAST",
    classA: ["metformin"],
    classB: ["iohexol", "iopamidol", "iodinated contrast", "iv contrast"],
    labelA: "Metformin",
    labelB: "Iodinated Contrast",
    severity: "WARNING",
    rationale: "Review eGFR and local radiology contrast policy regarding temporary metformin hold and lactic-acidosis caution.",
  },
  {
    id: "DDI_FQ_STEROID",
    classA: ["ciprofloxacin", "levofloxacin", "ofloxacin", "moxifloxacin"],
    classB: ["prednisolone", "methylprednisolone", "dexamethasone", "hydrocortisone"],
    labelA: "Fluoroquinolone",
    labelB: "Systemic Corticosteroid",
    severity: "WARNING",
    rationale: "Increased tendinopathy / tendon-rupture risk, notably in older adults.",
  },
  {
    id: "DDI_MACROLIDE_STATIN",
    classA: ["clarithromycin", "erythromycin"],
    classB: ["simvastatin", "atorvastatin", "lovastatin"],
    labelA: "Strong CYP3A4 Macrolide",
    labelB: "CYP3A4 Statin",
    severity: "WARNING",
    rationale: "Potential statin exposure increase and myopathy risk; verify alternative agent or temporary hold.",
  },
];

export interface StarterDdiFinding {
  ruleId: string;
  severity: "CRITICAL" | "WARNING";
  drugA: string;
  drugB: string;
  pairLabel: string;
  rationale: string;
}

function normalize(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function matchesClass(med: string, terms: readonly string[]): boolean {
  return terms.some((t) => med.includes(t));
}

export function checkStarterDrugInteractions(medicationNames: readonly string[]): {
  findings: StarterDdiFinding[];
  disclaimer: string;
} {
  const unique = Array.from(
    new Map(
      medicationNames
        .map((m) => [normalize(m), m.trim()] as const)
        .filter(([k]) => k.length >= 3)
    ).entries()
  );

  const findings: StarterDdiFinding[] = [];
  const seenKey = new Set<string>();

  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      const [normA, rawA] = unique[i];
      const [normB, rawB] = unique[j];

      for (const rule of STARTER_RULES) {
        const hitForward = matchesClass(normA, rule.classA) && matchesClass(normB, rule.classB);
        const hitReverse = matchesClass(normB, rule.classA) && matchesClass(normA, rule.classB);
        if (!hitForward && !hitReverse) continue;

        const key = `${rule.id}:${[normA, normB].sort().join("|")}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);

        findings.push({
          ruleId: rule.id,
          severity: rule.severity,
          drugA: rawA,
          drugB: rawB,
          pairLabel: `${rule.labelA} + ${rule.labelB}`,
          rationale: rule.rationale,
        });
      }
    }
  }

  return { findings, disclaimer: STARTER_DDI_DISCLAIMER };
}
