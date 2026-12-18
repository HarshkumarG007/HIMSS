import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  evaluateNpmAuditWithAllowlist,
  type AuditAllowlistFile,
  type NpmAuditReport,
} from "../../scripts/check-audit-allowlist";

const LIVE_EQUIVALENT_REPORT: NpmAuditReport = {
  vulnerabilities: {
    "@prisma/config": {
      name: "@prisma/config",
      severity: "high",
      via: ["effect"],
    },
    effect: {
      name: "effect",
      severity: "high",
      via: [
        {
          name: "effect",
          severity: "high",
          url: "https://github.com/advisories/GHSA-7589-6fvf-x4pw",
        },
      ],
    },
    prisma: {
      name: "prisma",
      severity: "high",
      via: ["@prisma/config"],
    },
  },
  metadata: { vulnerabilities: { critical: 0, high: 3 } },
};

describe("Trap 5 — Expiring npm audit allowlist gate", () => {
  it("allows valid non-expired Prisma CLI effect advisory from audit-allowlist.json", () => {
    const raw = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "audit-allowlist.json"), "utf8")
    ) as AuditAllowlistFile;

    const res = evaluateNpmAuditWithAllowlist(
      LIVE_EQUIVALENT_REPORT,
      raw,
      new Date("2026-12-18T00:00:00Z")
    );
    expect(res.ok).toBe(true);
    expect(res.criticalFindings).toEqual([]);
    expect(res.unallowlistedHighFindings).toEqual([]);
    expect(res.expiredEntries).toEqual([]);
    expect(res.allowlistedHighCount).toBe(1);
  });

  it("fails immediately when an allowlist entry is expired or an unallowlisted high/critical advisory appears", () => {
    const raw = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "audit-allowlist.json"), "utf8")
    ) as AuditAllowlistFile;

    // 1. Expired date fails even on known advisory
    const expiredRes = evaluateNpmAuditWithAllowlist(
      LIVE_EQUIVALENT_REPORT,
      raw,
      new Date("2027-04-01T00:00:00Z")
    );
    expect(expiredRes.ok).toBe(false);
    expect(expiredRes.expiredEntries.length).toBe(1);

    // 2. Un-allowlisted HIGH advisory fails
    const newHighReport: NpmAuditReport = {
      vulnerabilities: {
        ...LIVE_EQUIVALENT_REPORT.vulnerabilities,
        jose: {
          name: "jose",
          severity: "high",
          via: [
            {
              name: "jose",
              severity: "high",
              url: "https://github.com/advisories/GHSA-xxxx-yyyy-zzzz",
            },
          ],
        },
      },
      metadata: { vulnerabilities: { critical: 0, high: 4 } },
    };
    const newHighRes = evaluateNpmAuditWithAllowlist(
      newHighReport,
      raw,
      new Date("2026-12-18T00:00:00Z")
    );
    expect(newHighRes.ok).toBe(false);
    expect(newHighRes.unallowlistedHighFindings.join(" ")).toContain("GHSA-XXXX-YYYY-ZZZZ");

    // 3. CRITICAL advisory fails unconditionally even if allowlisted
    const critReport: NpmAuditReport = {
      vulnerabilities: {
        effect: {
          name: "effect",
          severity: "critical",
          via: [
            {
              name: "effect",
              severity: "critical",
              url: "https://github.com/advisories/GHSA-7589-6fvf-x4pw",
            },
          ],
        },
      },
      metadata: { vulnerabilities: { critical: 1, high: 0 } },
    };
    const critRes = evaluateNpmAuditWithAllowlist(
      critReport,
      raw,
      new Date("2026-12-18T00:00:00Z")
    );
    expect(critRes.ok).toBe(false);
    expect(critRes.criticalFindings.length).toBeGreaterThan(0);

    // 4. Network/registry error payload MUST fail closed rather than treating {} as clean
    expect(() =>
      evaluateNpmAuditWithAllowlist(
        { error: { summary: "ENOTFOUND" } } as unknown as NpmAuditReport,
        raw,
        new Date("2026-12-18T00:00:00Z")
      )
    ).toThrow(/fail-closed/i);
  });
});
