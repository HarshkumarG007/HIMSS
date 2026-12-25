import { searchClinicalCodes, type ClinicalCodeEntry } from "@/lib/clinical-codes";
import type { StaffLang } from "@/lib/i18n/staff";
import { deidentifyForAi } from "./deidentify";
import { checkStarterDrugInteractions, type StarterDdiFinding } from "./drug-interaction-starter";
import { computeEarlyWarningScore, type EarlyWarningInput, type EarlyWarningResult } from "./early-warning";
import { AI_GLOBAL_DISCLAIMER } from "./provider";

/**
 * Pure Local Explainable AI / NLP Clinical Assistance Engines (₹0, zero external egress).
 * Every output explicitly states:
 *  - deterministic local method & rationale
 *  - citations / matched evidence tokens
 *  - `needsClinicianReview: true`
 *  - `AI_GLOBAL_DISCLAIMER`
 */

export interface SoapDraftResult {
  subjective: string[];
  objective: string[];
  extractedVitals: {
    bloodPressure?: string;
    spo2?: string;
    temperature?: string;
    heartRate?: string;
    respRate?: string;
  };
  assessmentDraft: string[];
  planDraft: string[];
  missingSafetyChecks: string[];
  confidenceBand: "RULE_BASED_DRAFT";
  needsClinicianReview: true;
  disclaimer: string;
}

export function buildSoapDraftFromNote(rawSanitizedText: string): SoapDraftResult {
  const sentences = rawSanitizedText
    .split(/(?:\r?\n+|(?<=[.!?])\s+)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const subjective: string[] = [];
  const objective: string[] = [];
  const assessmentDraft: string[] = [];
  const planDraft: string[] = [];

  for (const s of sentences) {
    const lower = s.toLowerCase();
    if (/\b(?:plan|rx|prescrib|start|advise|follow[- ]?up|review in|order|repeat|discharge|return if)\b/.test(lower)) {
      planDraft.push(s);
    } else if (/\b(?:dx|diagnosis|impression|assessment|suspect|probable|likely|rule out|r\/o)\b/.test(lower)) {
      assessmentDraft.push(s);
    } else if (/\b(?:bp|spo2|temp|hr|pr|rr|o\/e|exam|afebrile|tender|wheeze|murmur|gcs|pupil)\b/.test(lower)) {
      objective.push(s);
    } else {
      subjective.push(s);
    }
  }

  const bpMatch = rawSanitizedText.match(/\b(?:bp|blood\s*pressure)\s*[:=-]?\s*(\d{2,3}\s*\/\s*\d{2,3})/i);
  const spo2Match = rawSanitizedText.match(/\b(?:spo2|o2\s*sat)\s*[:=-]?\s*(\d{2,3})(?:\s*%)?/i);
  const tempMatch = rawSanitizedText.match(/\b(?:temp(?:erature)?)\s*[:=-]?\s*(\d{2,3}(?:\.\d)?)(?:\s*([fc]))?/i);
  const hrMatch = rawSanitizedText.match(/\b(?:hr|pr|pulse)\s*[:=-]?\s*(\d{2,3})\b/i);
  const rrMatch = rawSanitizedText.match(/\b(?:rr|resp(?:iratory)?\s*rate)\s*[:=-]?\s*(\d{1,2})\b/i);

  const lowerAll = rawSanitizedText.toLowerCase();
  const missingSafetyChecks: string[] = [];
  if (!/\ballerg|nkda|no known drug\b/.test(lowerAll)) {
    missingSafetyChecks.push("No allergy inquiry or NKDA documentation detected in note.");
  }
  if (!bpMatch && !spo2Match && !tempMatch && !hrMatch) {
    missingSafetyChecks.push("No baseline vital signs extracted (BP / SpO2 / Temp / HR).");
  }
  if (!/\b(?:follow[- ]?up|review in|return if|red flag|emergency)\b/.test(lowerAll)) {
    missingSafetyChecks.push("No follow-up interval or red-flag return precautions detected.");
  }

  return {
    subjective,
    objective,
    extractedVitals: {
      ...(bpMatch ? { bloodPressure: bpMatch[1].replace(/\s+/g, "") } : {}),
      ...(spo2Match ? { spo2: `${spo2Match[1]}%` } : {}),
      ...(tempMatch ? { temperature: tempMatch[2] ? `${tempMatch[1]} ${tempMatch[2].toUpperCase()}` : tempMatch[1] } : {}),
      ...(hrMatch ? { heartRate: `${hrMatch[1]} /min` } : {}),
      ...(rrMatch ? { respRate: `${rrMatch[1]} /min` } : {}),
    },
    assessmentDraft,
    planDraft,
    missingSafetyChecks,
    confidenceBand: "RULE_BASED_DRAFT",
    needsClinicianReview: true,
    disclaimer: AI_GLOBAL_DISCLAIMER,
  };
}

export interface RankedCodeSuggestion {
  entry: ClinicalCodeEntry;
  score: number;
  matchedTokens: string[];
}

function tokenizeWords(s: string): string[] {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

const CLINICAL_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  sugar: ["diabetes", "glucose", "hba1c"],
  bp: ["hypertension", "blood"],
  fever: ["pyrexia", "dengue", "viral"],
  breathing: ["asthma", "copd", "spo2", "respiratory"],
  cough: ["uri", "respiratory", "pneumonia", "asthma"],
  pain: ["analgesic", "paracetamol", "ibuprofen"],
  infection: ["antibiotic", "amoxicillin", "azithromycin", "sepsis"],
  kidney: ["creatinine", "renal"],
  liver: ["hepatic", "alt"],
  anemia: ["hemoglobin", "cbc"],
};

export function rankClinicalCodeSuggestions(
  sanitizedQuery: string,
  systemFilter?: "ICD_10" | "ICD_11" | "LOINC" | "INN",
  limit = 5
): { suggestions: RankedCodeSuggestion[]; disclaimer: string } {
  const baseTokens = tokenizeWords(sanitizedQuery);
  const expanded = new Set<string>(baseTokens);
  for (const tok of baseTokens) {
    for (const syn of CLINICAL_SYNONYMS[tok] ?? []) expanded.add(syn);
  }

  const catalog: ClinicalCodeEntry[] =
    systemFilter === "LOINC"
      ? searchClinicalCodes("lab", "", 50)
      : systemFilter === "INN"
        ? searchClinicalCodes("drug", "", 50)
        : systemFilter === "ICD_10" || systemFilter === "ICD_11"
          ? searchClinicalCodes("diagnosis", "", 50)
          : [
              ...searchClinicalCodes("diagnosis", "", 50),
              ...searchClinicalCodes("lab", "", 50),
              ...searchClinicalCodes("drug", "", 50),
            ];
  const ranked: RankedCodeSuggestion[] = [];

  for (const entry of catalog) {
    const labelTokens = tokenizeWords(`${entry.code} ${entry.display} ${entry.category}`);
    const matched: string[] = [];
    let score = 0;

    for (const tok of expanded) {
      if (tok === entry.code.toLowerCase()) {
        score += 10;
        matched.push(tok);
      } else if (labelTokens.some((lt) => lt === tok)) {
        score += baseTokens.includes(tok) ? 4 : 2;
        matched.push(tok);
      } else if (tok.length >= 4 && labelTokens.some((lt) => lt.includes(tok) || tok.includes(lt))) {
        score += baseTokens.includes(tok) ? 2 : 1;
        matched.push(tok);
      }
    }

    if (score > 0) {
      ranked.push({
        entry,
        score,
        matchedTokens: Array.from(new Set(matched)),
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code));
  return {
    suggestions: ranked.slice(0, Math.min(Math.max(limit, 1), 10)),
    disclaimer:
      "Starter non-copyrighted vocabulary ONLY — NOT full licensed ICD-11 / SNOMED CT / RxNorm. Clinician must select and verify every code.",
  };
}

const HANDOUT_TEMPLATES: Record<
  StaffLang,
  {
    header: string;
    careLabel: string;
    followUpLabel: string;
    redFlagLabel: string;
    defaultRedFlags: string;
    stamp: string;
  }
> = {
  EN: {
    header: "Patient Care Instruction Summary (DRAFT)",
    careLabel: "Instructions to Follow",
    followUpLabel: "Recommended Follow-Up",
    redFlagLabel: "When to Seek Emergency Care (Dial 112 / 108 in India)",
    defaultRedFlags: "Chest pain, severe breathlessness, uncontrolled bleeding, fainting, confusion, or rapidly worsening fever.",
    stamp: "AI TEMPLATE DRAFT — MUST BE VERIFIED & SIGNED BY A LICENSED CLINICIAN BEFORE SHARING.",
  },
  HI: {
    header: "रोगी देखभाल निर्देश सारांश (ड्राफ़्ट)",
    careLabel: "पालन करने के निर्देश",
    followUpLabel: "अगली जांच / फॉलो-अप",
    redFlagLabel: "आपातकालीन सहायता कब लें (भारत में 112 / 108 पर कॉल करें)",
    defaultRedFlags: "सीने में दर्द, सांस लेने में गंभीर तकलीफ, अत्यधिक रक्तस्राव, बेहोशी, भ्रम, या तेज़ बुखार बढ़ना।",
    stamp: "ड्राफ़्ट टेम्पलेट — रोगी को देने से पहले चिकित्सक द्वारा सत्यापन आवश्यक है।",
  },
  MR: {
    header: "रुग्ण काळजी सूचना सारांश (मसुदा)",
    careLabel: "पाळायच्या सूचना",
    followUpLabel: "पुढील तपासणी",
    redFlagLabel: "आपत्कालीन मदत केव्हा घ्यावी (भारतात 112 / 108 वर कॉल करा)",
    defaultRedFlags: "छातीत दुखणे, श्वास घेण्यास तीव्र त्रास, जास्त रक्तस्राव, बेशुद्धी, किंवा वेगाने वाढणारा ताप.",
    stamp: "मसुदा — रुग्णास देण्यापूर्वी डॉक्टरांकडून पडताळणी आवश्यक.",
  },
  BN: {
    header: "রোগীর যত্নের নির্দেশনা সারসংক্ষেপ (খসড়া)",
    careLabel: "অনুসরণীয় নির্দেশনা",
    followUpLabel: "পরবর্তী সাক্ষাৎ",
    redFlagLabel: "কখন জরুরি সাহায্য নেবেন (ভারতে 112 / 108 ডায়াল করুন)",
    defaultRedFlags: "বুকে ব্যথা, তীব্র শ্বাসকষ্ট, অতিরিক্ত রক্তপাত, অজ্ঞান হয়ে যাওয়া বা দ্রুত জ্বর বৃদ্ধি।",
    stamp: "খসড়া — রোগীকে দেওয়ার আগে চিকিৎসকের যাচাই আবশ্যক।",
  },
  TA: {
    header: "நோயாளி பராமரிப்பு வழிகாட்டி (வரைவு)",
    careLabel: "பின்பற்ற வேண்டிய அறிவுரைகள்",
    followUpLabel: "அடுத்த பரிசோதனை",
    redFlagLabel: "எப்போது அவசர உதவி பெற வேண்டும் (இந்தியாவில் 112 / 108)",
    defaultRedFlags: "நெஞ்சு வலி, கடுமையான மூச்சுத் திணறல், அதிக இரத்தப்போக்கு, மயக்கம் அல்லது அதிகரிக்கும் காய்ச்சல்.",
    stamp: "வரைவு — நோயாளிக்கு வழங்கும் முன் மருத்துவரின் சரிபார்ப்பு அவசியம்.",
  },
};

export function buildMultilingualPatientHandout(input: {
  language: StaffLang;
  careInstructions: string;
  followUpDays?: number | null;
  redFlagSymptoms?: string | null;
}): {
  language: StaffLang;
  stamp: string;
  title: string;
  bodyText: string;
  needsClinicianReview: true;
  disclaimer: string;
} {
  const deid = deidentifyForAi(input.careInstructions);
  const tpl = HANDOUT_TEMPLATES[input.language];
  const followUpLine =
    input.followUpDays && input.followUpDays > 0
      ? `${tpl.followUpLabel}: ${input.followUpDays} day(s) (confirm exact date with clinic).`
      : `${tpl.followUpLabel}: As scheduled by your clinician.`;
  const redFlags = input.redFlagSymptoms?.trim()
    ? deidentifyForAi(input.redFlagSymptoms.trim()).sanitizedText
    : tpl.defaultRedFlags;

  const bodyText = [
    tpl.stamp,
    "",
    tpl.header,
    "----------------------------------------",
    `${tpl.careLabel}: ${deid.sanitizedText}`,
    followUpLine,
    "",
    `${tpl.redFlagLabel}: ${redFlags}`,
  ].join("\n");

  return {
    language: input.language,
    stamp: tpl.stamp,
    title: tpl.header,
    bodyText,
    needsClinicianReview: true,
    disclaimer:
      "Deterministic multilingual template wrapper (NOT a certified medical translation). Clinician must verify wording and dose comprehension.",
  };
}

export interface ClinicalSafetyBriefInput {
  patientId: string;
  allergies: ReadonlyArray<{ id: string; substance: string; severity: string }>;
  activeMedications: ReadonlyArray<{ id: string; medicationName: string }>;
  latestVitals?: EarlyWarningInput | null;
  spo2Series?: ReadonlyArray<{ recordedAt: string; spo2Pct: number }>;
  criticalLabs?: ReadonlyArray<{ id: string; testName: string; textValue: string }>;
}

export interface ClinicalSafetyBriefResult {
  patientId: string;
  earlyWarning: EarlyWarningResult | null;
  starterDdiFindings: StarterDdiFinding[];
  trendObservations: string[];
  citations: Array<{ kind: string; id: string; summary: string }>;
  mentalHealthNotesIncluded: false;
  needsClinicianReview: true;
  disclaimers: string[];
}

export function buildClinicalSafetyBrief(input: ClinicalSafetyBriefInput): ClinicalSafetyBriefResult {
  const citations: Array<{ kind: string; id: string; summary: string }> = [];
  for (const a of input.allergies) {
    citations.push({ kind: "ALLERGY", id: a.id, summary: `${a.severity}: ${a.substance}` });
  }
  for (const lab of input.criticalLabs ?? []) {
    citations.push({ kind: "CRITICAL_LAB", id: lab.id, summary: `${lab.testName}: ${lab.textValue}` });
  }

  const ddi = checkStarterDrugInteractions(input.activeMedications.map((m) => m.medicationName));
  const earlyWarning = input.latestVitals ? computeEarlyWarningScore(input.latestVitals) : null;

  const trendObservations: string[] = [];
  const spo2Pts = (input.spo2Series ?? []).filter((p) => Number.isFinite(p.spo2Pct));
  if (spo2Pts.length >= 2) {
    const oldest = spo2Pts[spo2Pts.length - 1];
    const newest = spo2Pts[0];
    const delta = newest.spo2Pct - oldest.spo2Pct;
    if (delta <= -3) {
      trendObservations.push(
        `Downward SpO2 trend observed: ${oldest.spo2Pct}% -> ${newest.spo2Pct}% (delta ${delta}%). Verify sensor and reassess patient.`
      );
    } else if (delta >= 3) {
      trendObservations.push(
        `Upward SpO2 trend observed: ${oldest.spo2Pct}% -> ${newest.spo2Pct}% (delta +${delta}%).`
      );
    }
  }
  if ((input.criticalLabs ?? []).length > 0) {
    trendObservations.push(
      `${input.criticalLabs!.length} critical lab result(s) flagged — verify clinician acknowledgement.`
    );
  }

  return {
    patientId: input.patientId,
    earlyWarning,
    starterDdiFindings: ddi.findings,
    trendObservations,
    citations,
    mentalHealthNotesIncluded: false,
    needsClinicianReview: true,
    disclaimers: [AI_GLOBAL_DISCLAIMER, ddi.disclaimer],
  };
}
