import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  APP_BRAND_NAME,
  DEMO_WATERMARK_ENFORCED,
  NON_AFFILIATION_NOTICE,
  PLACEHOLDER_CONTACT_EMAIL,
  PROTOTYPE_MODE_HEADER,
  PROTOTYPE_MODE_HEADER_VALUE,
  isDemoExternalDispatchBlocked,
  isDemoRuntimeEnforced,
} from "@/lib/reality/demo-enforcement";
import {
  CAPABILITY_DISCLOSURES,
  KNOWN_LIMITATIONS,
  LEGAL_FRAMEWORK_REGISTER,
  RELEASE_BLOCKERS,
} from "@/lib/reality/registry";
import {
  PRINT_SPECIMEN_STAMPS,
  findContextualWarningForPath,
} from "@/lib/reality/warning-registry";
import { buildFhirR4PatientBundle } from "@/lib/fhir-mapper";
import { getNotificationProvider } from "@/lib/notification-provider";
import { getPasswordResetDeliveryProvider } from "@/lib/password-reset-delivery";
import { getVerificationProvider } from "@/lib/verification-provider";
import { proxy } from "@/proxy";
import robots from "@/app/robots";

describe("REALITY FIRST — Transparency, Enforcement & Legal Hygiene Suite", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("enforces permanent DEMO identity with no casual env-var kill switch", () => {
    expect(DEMO_WATERMARK_ENFORCED).toBe(true);
    expect(isDemoRuntimeEnforced()).toBe(true);
    expect(APP_BRAND_NAME).toBe("HospitalOS — DEMO");
    expect(APP_BRAND_NAME).not.toContain("HIMSS");
    expect(NON_AFFILIATION_NOTICE).toContain("Not affiliated with");
    expect(PLACEHOLDER_CONTACT_EMAIL).toBe("configure-before-public-launch@example.invalid");
  });

  it("requires complete honest metadata on every capability, limitation, legal entry, and blocker", () => {
    expect(CAPABILITY_DISCLOSURES.length).toBeGreaterThanOrEqual(15);
    for (const cap of CAPABILITY_DISCLOSURES) {
      expect(cap.productionApproval, `${cap.id} must stay not_approved`).toBe("not_approved");
      expect(cap.independentValidation, `${cap.id} must stay false`).toBe(false);
      expect(cap.limitations.length).toBeGreaterThan(0);
      expect(cap.potentialConsequences.length).toBeGreaterThan(0);
      expect(cap.safeguards.length).toBeGreaterThan(0);
      expect(cap.evidence.length).toBeGreaterThan(0);
      expect(cap.explicitlyNotClaimed.length).toBeGreaterThan(0);
    }

    expect(KNOWN_LIMITATIONS.length).toBeGreaterThanOrEqual(10);
    expect(LEGAL_FRAMEWORK_REGISTER.length).toBeGreaterThanOrEqual(8);
    for (const leg of LEGAL_FRAMEWORK_REGISTER) {
      expect(leg.reviewStatus).toBe("UNREVIEWED_DRAFT_REQUIRES_COUNSEL");
    }
    expect(RELEASE_BLOCKERS.some((b) => b.requirement.includes(PLACEHOLDER_CONTACT_EMAIL))).toBe(true);
  });

  it("maps routes to appropriate L1-L4 contextual warnings and all 5 print document stamps", () => {
    expect(findContextualWarningForPath("/book").level).toBe("L4_PROHIBITED_RELIANCE");
    expect(findContextualWarningForPath("/kiosk").level).toBe("L4_PROHIBITED_RELIANCE");
    expect(findContextualWarningForPath("/queue/abc123").level).toBe("L4_PROHIBITED_RELIANCE");
    expect(findContextualWarningForPath("/display/MAIN").level).toBe("L4_PROHIBITED_RELIANCE");

    for (const p of ["/pharmacy", "/lab", "/operations", "/telemedicine", "/consultations", "/patients/p1", "/hic/mental-health", "/portal"]) {
      expect(findContextualWarningForPath(p).level, `${p} must be L3`).toBe("L3_SAFETY_CRITICAL");
    }
    for (const p of ["/billing", "/billing/masters", "/reports", "/settings/abdm", "/audit-logs", "/settings/security", "/users"]) {
      expect(findContextualWarningForPath(p).level, `${p} must be L2`).toBe("L2_CAUTION");
    }
    expect(findContextualWarningForPath("/login").level).toBe("L1_INFO");
    expect(findContextualWarningForPath("/dashboard").level).toBe("L1_INFO");

    expect(PRINT_SPECIMEN_STAMPS.BILL.stamp).toContain("NOT A VALID TAX INVOICE");
    expect(PRINT_SPECIMEN_STAMPS.CONSULTATION.stamp).toContain("NOT A VALID PRESCRIPTION");
    expect(PRINT_SPECIMEN_STAMPS.DISCHARGE.stamp).toContain("NOT A DISCHARGE ORDER");
    expect(PRINT_SPECIMEN_STAMPS.CARE_CONSENT.stamp).toContain("NOT A LEGAL CONSENT FORM");
    expect(PRINT_SPECIMEN_STAMPS.LAB_REPORT.stamp).toContain("NOT A DIAGNOSTIC REPORT");
  });

  it("blocks real outbound SMS/WhatsApp/email/OTP dispatch when DEMO_BLOCK_EXTERNAL_INTEGRATIONS=true or VERCEL_ENV=preview with zero override bypass", () => {
    vi.stubEnv("DEMO_BLOCK_EXTERNAL_INTEGRATIONS", "true");
    vi.stubEnv("SMS_DLT_API_URL", "https://sms.example.invalid/send");
    vi.stubEnv("WHATSAPP_API_URL", "https://wa.example.invalid/send");
    vi.stubEnv("RESEND_API_KEY", "re_fake_key_123456");
    vi.stubEnv("PASSWORD_RESET_FROM_EMAIL", "noreply@example.invalid");
    vi.stubEnv("OTP_PROVIDER", "TRAI_DLT");
    vi.stubEnv("ALLOW_LIVE_EXTERNAL_IN_PREVIEW", "true");

    expect(isDemoExternalDispatchBlocked()).toBe(true);
    expect(getNotificationProvider().name).toBe("DEMO_NOOP_NOTIFIER");
    expect(getPasswordResetDeliveryProvider().name).toBe("DEMO_NOOP");
    expect(getVerificationProvider().isDemoStub).toBe(true);

    // Also blocks automatically on Vercel Preview (and fails closed 503 on OTP in NODE_ENV=production)
    vi.stubEnv("DEMO_BLOCK_EXTERNAL_INTEGRATIONS", "");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NODE_ENV", "production");
    expect(isDemoExternalDispatchBlocked()).toBe(true);
    expect(getNotificationProvider().name).toBe("DEMO_NOOP_NOTIFIER");
    expect(getPasswordResetDeliveryProvider().name).toBe("DEMO_NOOP");
    expect(() => getVerificationProvider()).toThrow(/blocked in demonstration\/preview mode/i);
  });

  it("protects all Slice 6-10 routes in proxy.ts and attaches X-Prototype-Mode headers without blocking public transparency pages", async () => {
    vi.stubEnv("AUTH_SECRET", "reality-first-unit-test-secret-32-plus-chars");

    for (const p of ["/pharmacy", "/lab", "/operations", "/telemedicine", "/portal"]) {
      const res = await proxy(new NextRequest(`http://localhost:3000${p}`, { method: "GET" }));
      expect(res.status, `${p} must redirect unauth`).toBe(307);
      expect(res.headers.get("location")).toContain(`/login?next=${encodeURIComponent(p)}`);
      expect(res.headers.get(PROTOTYPE_MODE_HEADER)).toBe(PROTOTYPE_MODE_HEADER_VALUE);
    }

    for (const pub of ["/transparency", "/known-limitations", "/security", "/legal"]) {
      const res = await proxy(new NextRequest(`http://localhost:3000${pub}`, { method: "GET" }));
      expect(res.status, `${pub} must be publicly reachable`).toBe(200);
      expect(res.headers.get(PROTOTYPE_MODE_HEADER)).toBe(PROTOTYPE_MODE_HEADER_VALUE);
    }

    const apiRes = await proxy(new NextRequest("http://localhost:3000/api/health", { method: "GET" }));
    expect(apiRes.headers.get(PROTOTYPE_MODE_HEADER)).toBe(PROTOTYPE_MODE_HEADER_VALUE);
  });

  it("tags FHIR R4 Bundles via standard meta.tag/HTEST/Composition.text without illegal root properties", () => {
    const bundle = buildFhirR4PatientBundle({
      facilityCode: "MAIN",
      patient: {
        id: "pat_r",
        uhid: "HIMS-2026-99999",
        fullName: "Synth Demo",
        gender: "OTHER",
        dateOfBirth: null,
        phone: "9999900001",
      },
      allergies: [],
      vitals: [],
    });

    expect(bundle.meta.tag.some((t) => t.code === "DEMO")).toBe(true);
    expect(bundle.meta.security.some((s) => s.code === "HTEST")).toBe(true);
    expect(Object.keys(bundle).sort()).toEqual([
      "entry",
      "id",
      "identifier",
      "meta",
      "resourceType",
      "timestamp",
      "type",
    ]);
    const comp = bundle.entry[0].resource as { text?: { div?: string } };
    expect(comp.text?.div).toContain("DEMONSTRATION BUNDLE");
  });

  it("keeps strict-CSP watermark CSS, robots noindex, print stamps, seed hygiene, Jitsi removal, and all 10 draft governance docs in place", () => {
    expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" });

    const root = process.cwd();
    const layout = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
    expect(layout).toContain("DemoWatermark");
    expect(layout).toContain("RealityRibbon");
    expect(layout).toContain("index: false");

    const css = fs.readFileSync(path.join(root, "src/styles/demo-watermark.css"), "utf8");
    expect(css).toContain(".reality-watermark-screen");
    expect(css).toContain(".reality-watermark-print");
    expect(css).toContain("@media print");

    const seed = fs.readFileSync(path.join(root, "prisma/seed-data.ts"), "utf8");
    const loginPage = fs.readFileSync(path.join(root, "src/app/(auth)/login/page.tsx"), "utf8");
    for (const weak of ["Admin@1234", "Reception@1234", "Doctor@1234"]) {
      expect(seed).not.toContain(weak);
      expect(loginPage).not.toContain(weak);
    }

    const telemed = fs.readFileSync(path.join(root, "src/components/TelemedicineWorkspace.tsx"), "utf8");
    expect(telemed).not.toContain("meet.jit.si");

    const hicPage = fs.readFileSync(path.join(root, "src/app/(dashboard)/hic/page.tsx"), "utf8");
    expect(hicPage).not.toContain("HIMSS Holistic");

    for (const authPage of [
      "src/app/(auth)/login/page.tsx",
      "src/app/(auth)/forgot-password/page.tsx",
      "src/app/(auth)/reset-password/page.tsx",
    ]) {
      const src = fs.readFileSync(path.join(root, authPage), "utf8");
      expect(src, authPage).toContain("PathContextualWarning");
    }

    const demoGuardSrc = fs.readFileSync(path.join(root, "src/lib/reality/demo-enforcement.ts"), "utf8");
    expect(demoGuardSrc).not.toContain("ALLOW_LIVE_EXTERNAL_IN_PREVIEW");

    for (const printFile of [
      "src/app/(print)/print/bills/[id]/page.tsx",
      "src/app/(print)/print/consents/[id]/page.tsx",
      "src/app/(print)/print/consultations/[id]/page.tsx",
      "src/app/(print)/print/discharges/[id]/page.tsx",
      "src/app/(print)/print/lab/[id]/page.tsx",
    ]) {
      const src = fs.readFileSync(path.join(root, printFile), "utf8");
      expect(src, printFile).toContain("PrintSpecimenStamp");
      expect(src, printFile).toContain("print-sheet");
    }

    for (const doc of [
      "DISCLAIMER.md",
      "TERMS_OF_DEMO_USE.md",
      "PRIVACY_NOTICE.md",
      "SECURITY_POLICY.md",
      "RESPONSIBLE_DISCLOSURE.md",
      "CLINICAL_SAFETY_NOTICE.md",
      "THIRD_PARTY_SERVICES.md",
      "KNOWN_LIMITATIONS.md",
      "INTENDED_USE.md",
      "RELEASE_READINESS.md",
      "public/.well-known/security.txt",
    ]) {
      expect(fs.existsSync(path.join(root, doc)), `missing ${doc}`).toBe(true);
    }
  });
});
