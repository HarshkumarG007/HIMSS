import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

export interface AuditAllowlistEntry {
  id: string;
  package: string;
  expires: string;
  reason: string;
}

export interface AuditAllowlistFile {
  advisories: AuditAllowlistEntry[];
}

export interface NpmAuditViaObject {
  source?: number;
  name?: string;
  url?: string;
  severity?: string;
  title?: string;
}

export interface NpmAuditVulnerabilityNode {
  name: string;
  severity: string;
  via: Array<string | NpmAuditViaObject>;
  effects?: string[];
}

export interface NpmAuditReport {
  error?: unknown;
  vulnerabilities?: Record<string, NpmAuditVulnerabilityNode>;
  metadata?: {
    vulnerabilities?: {
      critical?: number;
      high?: number;
    };
  };
}

export function extractGhsaId(url?: string): string | null {
  if (!url) return null;
  const match = /GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/i.exec(url);
  return match ? match[0].toUpperCase() : null;
}

export function evaluateNpmAuditWithAllowlist(
  report: NpmAuditReport,
  allowlist: AuditAllowlistFile,
  now = new Date()
): {
  ok: boolean;
  expiredEntries: string[];
  criticalFindings: string[];
  unallowlistedHighFindings: string[];
  allowlistedHighCount: number;
} {
  const expiredEntries: string[] = [];
  const activeAllowMap = new Map<string, AuditAllowlistEntry>();

  if (report.error || !report.vulnerabilities || !report.metadata?.vulnerabilities) {
    throw new Error(
      `Invalid or incomplete npm audit JSON report (fail-closed): ${JSON.stringify(report.error ?? "missing vulnerabilities/metadata")}`
    );
  }

  for (const entry of allowlist.advisories) {
    const expiryIso = /^\d{4}-\d{2}-\d{2}$/.test(entry.expires)
      ? `${entry.expires}T23:59:59.999Z`
      : entry.expires;
    const expiryMs = Date.parse(expiryIso);
    if (!Number.isFinite(expiryMs) || expiryMs < now.getTime()) {
      expiredEntries.push(`${entry.id} (${entry.package}, expired ${entry.expires})`);
    } else {
      activeAllowMap.set(`${entry.id.toUpperCase()}::${entry.package}`, entry);
    }
  }

  const vulnerabilities = report.vulnerabilities ?? {};
  const criticalFindings: string[] = [];
  const unallowlistedLeafHigh = new Set<string>();
  const allowlistedPackages = new Set<string>();

  for (const [pkgName, node] of Object.entries(vulnerabilities)) {
    if (node.severity === "critical") {
      criticalFindings.push(`${pkgName} (critical)`);
    }
    for (const viaItem of node.via ?? []) {
      if (typeof viaItem === "object" && viaItem !== null) {
        const sev = (viaItem.severity || node.severity || "").toLowerCase();
        if (sev === "critical") {
          criticalFindings.push(`${pkgName}:${viaItem.name ?? pkgName} (${extractGhsaId(viaItem.url) ?? "critical"})`);
          continue;
        }
        if (sev === "high") {
          const ghsa = extractGhsaId(viaItem.url);
          const leafPkg = viaItem.name ?? pkgName;
          const match = ghsa ? activeAllowMap.get(`${ghsa}::${leafPkg}`) : undefined;
          if (match) {
            allowlistedPackages.add(pkgName);
          } else {
            unallowlistedLeafHigh.add(`${leafPkg}:${ghsa ?? "UNKNOWN_ADVISORY"}`);
          }
        }
      }
    }
  }

  // Propagated high packages are allowed only if all their root causes are allowlisted
  const memo = new Map<string, boolean>();
  const isNodeFullyAllowlisted = (pkgName: string, stack = new Set<string>()): boolean => {
    if (memo.has(pkgName)) return memo.get(pkgName)!;
    if (stack.has(pkgName)) return true;
    const node = vulnerabilities[pkgName];
    if (!node || node.severity !== "high") {
      memo.set(pkgName, true);
      return true;
    }

    stack.add(pkgName);
    let allClean = true;
    for (const viaItem of node.via ?? []) {
      if (typeof viaItem === "string") {
        if (!isNodeFullyAllowlisted(viaItem, stack)) {
          allClean = false;
          break;
        }
      } else if ((viaItem.severity || node.severity) === "high") {
        const ghsa = extractGhsaId(viaItem.url);
        const leafPkg = viaItem.name ?? pkgName;
        if (!ghsa || !activeAllowMap.has(`${ghsa}::${leafPkg}`)) {
          allClean = false;
          break;
        }
      }
    }
    stack.delete(pkgName);
    memo.set(pkgName, allClean);
    return allClean;
  };

  for (const [pkgName, node] of Object.entries(vulnerabilities)) {
    if (node.severity === "high" && !isNodeFullyAllowlisted(pkgName)) {
      unallowlistedLeafHigh.add(`${pkgName} (high)`);
    }
  }

  const unallowlistedHighFindings = [...unallowlistedLeafHigh];
  const criticalMetaCount = report.metadata?.vulnerabilities?.critical ?? 0;
  if (criticalMetaCount > 0 && criticalFindings.length === 0) {
    criticalFindings.push(`metadata.critical=${criticalMetaCount}`);
  }

  const ok =
    expiredEntries.length === 0 &&
    criticalFindings.length === 0 &&
    unallowlistedHighFindings.length === 0;

  return {
    ok,
    expiredEntries,
    criticalFindings,
    unallowlistedHighFindings,
    allowlistedHighCount: allowlistedPackages.size,
  };
}

function main() {
  const allowlistPath = path.resolve(process.cwd(), "audit-allowlist.json");
  const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8")) as AuditAllowlistFile;

  const auditCmd = spawnSync("npm", ["audit", "--omit=dev", "--json"], {
    encoding: "utf8",
    shell: true,
  });

  const rawJson = auditCmd.stdout?.trim();
  if (!rawJson) {
    throw new Error(`npm audit --omit=dev --json returned empty output: ${auditCmd.stderr}`);
  }

  const report = JSON.parse(rawJson) as NpmAuditReport;
  const result = evaluateNpmAuditWithAllowlist(report, allowlist);

  if (!result.ok) {
    console.error("DEPENDENCY AUDIT GATE FAILED:", JSON.stringify(result, null, 2));
    process.exit(1);
  }

  console.log(
    `AUDIT DEPS OK: critical=0, unallowlistedHigh=0, expiredAllowlist=0, allowlistedHigh=${result.allowlistedHighCount}`
  );
}

const isEntrypoint =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/check-audit-allowlist.ts");

if (isEntrypoint) {
  main();
}
