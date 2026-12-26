import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Pure deterministic pitch-sandbox engines for GAP-07 (Institutional Protocol Library)
 * and GAP-08 / External Integration Contracts (DEMO_NOOP).
 * ZERO database access, ZERO outbound network calls, ZERO fake certifications.
 */

export interface InstitutionalProtocolVersion {
  id: string;
  code: string;
  title: string;
  specialty: string;
  version: number;
  status: "DRAFT" | "CLINICIAN_APPROVED" | "SUPERSEDED";
  owner: string;
  reviewDueIso: string;
  summary: string;
  citation: string;
}

export const SYNTHETIC_PROTOCOLS: readonly InstitutionalProtocolVersion[] = [
  {
    id: "prot_sepsis_v1",
    code: "SOP-ED-001",
    title: "Adult Sepsis Screening & Hour-1 Checklist (Illustrative)",
    specialty: "Emergency / ICU",
    version: 1,
    status: "SUPERSEDED",
    owner: "Dr. Synthetic Lead (Placeholder)",
    reviewDueIso: "2025-12-31T00:00:00.000Z",
    summary: "Historical v1 baseline retained strictly for immutable audit lineage.",
    citation: "DEMO PLACEHOLDER — Replace with licensed institutional guideline",
  },
  {
    id: "prot_sepsis_v2",
    code: "SOP-ED-001",
    title: "Adult Sepsis Screening & Hour-1 Checklist (Illustrative)",
    specialty: "Emergency / ICU",
    version: 2,
    status: "CLINICIAN_APPROVED",
    owner: "Dr. Synthetic Lead (Placeholder)",
    reviewDueIso: "2026-06-01T00:00:00.000Z",
    summary: "Structured lactate/culture/fluid review checklist. Zero auto-applied orders.",
    citation: "DEMO PLACEHOLDER — Replace with licensed institutional guideline",
  },
  {
    id: "prot_ams_v1",
    code: "SOP-ID-004",
    title: "Antimicrobial Stewardship De-escalation Review (Illustrative)",
    specialty: "Medicine / Pharmacy",
    version: 1,
    status: "CLINICIAN_APPROVED",
    owner: "Clinical Pharmacy Committee (Placeholder)",
    reviewDueIso: "2027-06-30T00:00:00.000Z",
    summary: "48-hour culture-guided antibiotic review prompt requiring attending sign-off.",
    citation: "DEMO PLACEHOLDER — Replace with licensed institutional guideline",
  },
  {
    id: "prot_discharge_v1",
    code: "SOP-IPD-012",
    title: "Safe Discharge Medication Reconciliation Checklist",
    specialty: "Nursing / Medicine",
    version: 1,
    status: "DRAFT",
    owner: "Quality Lead (Placeholder)",
    reviewDueIso: "2027-03-31T00:00:00.000Z",
    summary: "Draft checklist awaiting medical director approval before clinical activation.",
    citation: "DEMO PLACEHOLDER — Unapproved institutional draft",
  },
];

export function evaluateProtocolLibrary(input: {
  query?: string;
  includeSuperseded?: boolean;
  nowIso?: string;
}) {
  const nowMs = Date.parse(input.nowIso ?? "2026-12-26T00:00:00.000Z");
  const q = input.query?.trim().toLowerCase() ?? "";

  const rows = SYNTHETIC_PROTOCOLS.filter((p) => {
    if (!input.includeSuperseded && p.status === "SUPERSEDED") return false;
    if (!q) return true;
    return (
      p.code.toLowerCase().includes(q) ||
      p.title.toLowerCase().includes(q) ||
      p.specialty.toLowerCase().includes(q)
    );
  }).map((p) => {
    const expired = Date.parse(p.reviewDueIso) < nowMs;
    return {
      ...p,
      reviewExpired: expired,
      autoAppliedOrders: false as const,
      warningBanner:
        p.status === "DRAFT"
          ? "DRAFT — NOT APPROVED FOR CLINICAL REFERENCE"
          : p.status === "SUPERSEDED"
            ? "SUPERSEDED — HISTORICAL AUDIT COPY ONLY"
            : expired
              ? "REVIEW EXPIRED — HARD BANNER PENDING COMMITTEE RE-APPROVAL"
              : null,
    };
  });

  return {
    protocols: rows,
    disclaimer: "PITCH SANDBOX ONLY — Candidate #59; illustrative placeholder SOPs, NOT licensed medical advice.",
  };
}

export function verifyDemoPaymentWebhook(input: {
  payloadJson: string;
  signatureHex: string;
  signingSecret: string;
  idempotencyKey: string;
  seenKeys: readonly string[];
}) {
  const expected = createHmac("sha256", input.signingSecret).update(input.payloadJson, "utf8").digest("hex");
  const validHex = /^[a-f0-9]{64}$/i.test(input.signatureHex);
  const sigMatch =
    validHex &&
    timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(input.signatureHex, "hex"));
  const duplicate = input.seenKeys.includes(input.idempotencyKey);

  return {
    signatureValid: sigMatch,
    duplicateReplay: duplicate,
    accepted: sigMatch && !duplicate,
    expectedDemoSignaturePreview: expected.slice(0, 12) + "…",
    dispatchMode: "DEMO_NOOP",
    status: !sigMatch ? "REJECTED_BAD_SIGNATURE" : duplicate ? "IDEMPOTENT_REPLAY_IGNORED" : "ACCEPTED_SANDBOX_ONLY",
  };
}

export function simulateIntegrationContracts(input: {
  abdmStep: "CONSENT_REQUESTED" | "CONSENT_GRANTED" | "DATA_PULLED" | "CONSENT_REVOKED";
  webhookTamperTest?: boolean;
  dltTemplateRegistered?: boolean;
  turnConfigured?: boolean;
  rmpVerified?: boolean;
  grievanceDaysOpen?: number;
  caregiverProxyExpired?: boolean;
}) {
  const demoSecret = "demo-only-non-production-webhook-key";
  const payload = JSON.stringify({ event: "payment.captured", amountPaise: 50000, receipt: "DEMO-001" });
  const goodSig = createHmac("sha256", demoSecret).update(payload, "utf8").digest("hex");
  const webhook = verifyDemoPaymentWebhook({
    payloadJson: payload,
    signatureHex: input.webhookTamperTest ? `${goodSig.slice(0, -1)}${goodSig.endsWith("0") ? "1" : "0"}` : goodSig,
    signingSecret: demoSecret,
    idempotencyKey: "idem_demo_001",
    seenKeys: [],
  });

  const grievanceDays = Math.max(0, input.grievanceDaysOpen ?? 2);
  return {
    mode: "DEMO_NOOP",
    liveExternalCallsMade: 0,
    abdmM1M3Contract: {
      currentState: input.abdmStep,
      mentalHealthNotesExcluded: true,
      liveNhaCertified: false,
    },
    paymentWebhookContract: webhook,
    messagingContract: {
      dltTemplateRegistered: Boolean(input.dltTemplateRegistered),
      channelAllowed: Boolean(input.dltTemplateRegistered) ? "READY_WHEN_VENDOR_KEYS_SET" : "BLOCKED_TRAI_DLT_REQUIRED",
    },
    telemedicineContract: {
      turnSfuConfigured: Boolean(input.turnConfigured),
      rmpIdentityVerified: Boolean(input.rmpVerified),
      productionReady: Boolean(input.turnConfigured && input.rmpVerified),
    },
    dpdpGrievanceAndProxy: {
      grievanceDaysOpen: grievanceDays,
      slaBreached: grievanceDays > 7,
      caregiverProxyAccess: input.caregiverProxyExpired ? "EXPIRED_DENIED" : "TIME_BOXED_NON_MH_ONLY",
      mentalHealthExcluded: true,
    },
    voiceDraftContract: {
      endpointPolicy: "LOOPBACK_OR_LAN_WHISPER_ONLY",
      cloudSttBlockedForPhi: true,
      audioPersisted: false,
    },
    disclaimer: "CONTRACT SIMULATOR ONLY — Zero live vendors, zero SMS/WhatsApp sent, zero payment capture, zero ABDM/CDSCO certification.",
  };
}
