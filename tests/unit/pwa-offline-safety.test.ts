import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("Track 1 (ADR-033) — Zero-PHI PWA Shell & Tauri 2 Hardening Checks", () => {
  it("keeps public/sw.js strictly shell-only and never caches /api/ or clinical HTML routes", () => {
    const swSrc = fs.readFileSync(path.resolve(process.cwd(), "public/sw.js"), "utf8");
    expect(swSrc).toContain('if (url.pathname.startsWith("/api/")) return;');
    expect(swSrc).toContain('"/patients"');
    expect(swSrc).toContain('"/consultations"');
    expect(swSrc).toContain('"/hic"');
    expect(swSrc).toContain('"/audit-logs"');
    expect(swSrc).toContain('"/offline.html"');
    const swCodeOnly = swSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(swCodeOnly).not.toMatch(/indexedDB/i);
    expect(swCodeOnly).not.toMatch(/localStorage/i);
  });

  it("keeps Tauri 2 desktop thin-client hardened (no globalTauri, no shell/fs permissions, HTTPS-only)", () => {
    const conf = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "src-tauri/tauri.conf.json"), "utf8")
    );
    expect(conf.app.withGlobalTauri).toBe(false);
    expect(conf.app.security.csp).not.toContain("unsafe-eval");
    // Single hardened window created exclusively in main.rs setup() (no unguarded config window)
    expect(conf.app.windows).toEqual([]);

    const mainRs = fs.readFileSync(
      path.resolve(process.cwd(), "src-tauri/src/main.rs"),
      "utf8"
    );
    expect(mainRs).toContain("WebviewWindowBuilder::new");
    expect(mainRs).toContain("https://{allowed_host}/dashboard");
    expect(mainRs).toContain(".on_navigation(");
    expect(mainRs).toContain("NewWindowResponse::Deny");

    const caps = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "src-tauri/capabilities/default.json"), "utf8")
    );
    expect(caps.permissions).toEqual(["core:default"]);
  });

  it("provides on-prem PostgreSQL 18 Docker Compose without published DB port 5432", () => {
    const compose = fs.readFileSync(
      path.resolve(process.cwd(), "deploy/onprem/compose.onprem.yml"),
      "utf8"
    );
    expect(compose).toContain("postgres:18-alpine");
    expect(compose).not.toContain("5432:5432");
    expect(compose).toContain("internal: true");
  });
});
