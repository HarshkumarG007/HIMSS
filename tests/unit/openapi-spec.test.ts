import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOpenApiSpec } from "@/lib/openapi-spec";

function collectActualOperations(): string[] {
  const apiRoot = path.join(process.cwd(), "src", "app", "api");
  const ops: string[] = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name === "route.ts") {
        const parts = path.relative(apiRoot, full).split(path.sep);
        parts.pop();
        if (parts.includes("[...catchall]")) continue;
        const routeUrl =
          "/api/" + parts.join("/").replace(/\[([^\]]+)\]/g, "{$1}");
        const src = fs.readFileSync(full, "utf8");
        const methods = [
          ...new Set(
            [...src.matchAll(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map(
              (m) => m[1].toLowerCase()
            )
          ),
        ];
        for (const method of methods) {
          ops.push(`${method} ${routeUrl}`);
        }
      }
    }
  }

  walk(apiRoot);
  return ops.sort();
}

describe("OpenAPI 3.1 complete route parity", () => {
  it("matches every non-catchall route and HTTP method under src/app/api with zero drift", () => {
    const spec = buildOpenApiSpec();
    expect(spec.openapi).toBe("3.1.0");
    expect(spec["x-prototype-only"]).toBe(true);
    expect(spec["x-clinical-validation"]).toBe("UNVALIDATED");
    expect(spec["x-release-verdict"]).toBe("FAIL_HARD_HOLD");
    expect(spec.components.securitySchemes).toHaveProperty("sessionCookie");
    expect(spec.components.securitySchemes).toHaveProperty("platformCookie");
    expect(spec.components.securitySchemes).toHaveProperty("kioskDeviceToken");
    expect(spec.components.securitySchemes).toHaveProperty("cronBearer");

    const specOps: string[] = [];
    for (const [routePath, methods] of Object.entries(spec.paths)) {
      for (const method of Object.keys(methods)) {
        specOps.push(`${method.toLowerCase()} ${routePath}`);
      }
    }
    specOps.sort();

    const actualOps = collectActualOperations();
    expect(specOps).toEqual(actualOps);
    expect(specOps.length).toBeGreaterThanOrEqual(250);
  });

  it("declares path parameters for every dynamic {param} route and explicit security arrays", () => {
    const spec = buildOpenApiSpec();
    for (const [routePath, methods] of Object.entries(spec.paths)) {
      const expectedParams = [...routePath.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      for (const [method, rawOp] of Object.entries(methods)) {
        const op = rawOp as {
          summary: string;
          tags: string[];
          security: unknown[];
          parameters?: Array<{ name: string; in: string; required: boolean }>;
        };
        expect(op.summary.length, `${method} ${routePath} summary`).toBeGreaterThan(3);
        expect(op.tags.length, `${method} ${routePath} tag`).toBeGreaterThan(0);
        expect(Array.isArray(op.security), `${method} ${routePath} security`).toBe(true);
        const paramNames = (op.parameters ?? []).map((p) => p.name);
        expect(paramNames, `${method} ${routePath} params`).toEqual(expectedParams);
      }
    }
  });

  it("keeps static docs/openapi.yaml synced with buildOpenApiSpec() (197 paths, zero stale title)", () => {
    const yamlPath = path.join(process.cwd(), "docs", "openapi.yaml");
    const yamlText = fs.readFileSync(yamlPath, "utf8");
    const spec = buildOpenApiSpec();

    expect(yamlText).toContain('openapi: "3.1.0"');
    expect(yamlText).toContain('title: "HospitalOS — DEMO REST API"');
    expect(yamlText).not.toContain("title: HIMSS Portal REST API");

    const yamlPaths = [...yamlText.matchAll(/^  "(\/api\/[^"]+)":\s*$/gm)].map((m) => m[1]).sort();
    const specPaths = Object.keys(spec.paths).sort();
    expect(yamlPaths).toEqual(specPaths);
  });
});
