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
    expect(swSrc).toContain('"/print"');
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

  it("provides on-prem PostgreSQL 18 Docker Compose without published DB port 5432 and pins base image digests", () => {
    const compose = fs.readFileSync(
      path.resolve(process.cwd(), "deploy/onprem/compose.onprem.yml"),
      "utf8"
    );
    expect(compose).toContain("postgres:18-alpine@sha256:");
    expect(compose).toContain("caddy:2-alpine@sha256:");
    expect(compose).not.toContain("5432:5432");
    expect(compose).toContain("internal: true");

    const dockerfile = fs.readFileSync(
      path.resolve(process.cwd(), "deploy/onprem/Dockerfile.onprem"),
      "utf8"
    );
    const fromLines = dockerfile.split(/\r?\n/).filter((l) => l.startsWith("FROM "));
    expect(fromLines.length).toBeGreaterThanOrEqual(3);
    for (const line of fromLines) {
      expect(line).toMatch(/@sha256:[0-9a-f]{64}/);
    }
  });

  it("mounts ServiceWorkerRegistrar in RootLayout to register /sw.js only over HTTPS or localhost", () => {
    const layout = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/layout.tsx"),
      "utf8"
    );
    expect(layout).toContain("ServiceWorkerRegistrar");

    const registrar = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ServiceWorkerRegistrar.tsx"),
      "utf8"
    );
    expect(registrar).toContain('register("/sw.js"');
    expect(registrar).toContain('protocol !== "https:"');
  });

  it("ships raster PWA/iPadOS icons and Tauri 2 desktop bundle icons with safe-area viewport metadata", () => {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const rel of [
      "public/icons/apple-touch-icon.png",
      "public/icons/icon-192.png",
      "public/icons/icon-512.png",
      "src-tauri/icons/32x32.png",
      "src-tauri/icons/128x128.png",
      "src-tauri/icons/128x128@2x.png",
      "src-tauri/icons/icon.ico",
    ]) {
      const full = path.resolve(process.cwd(), rel);
      expect(fs.existsSync(full), `missing icon ${rel}`).toBe(true);
      if (rel.endsWith(".png")) {
        expect(fs.readFileSync(full).subarray(0, 8).equals(pngSig)).toBe(true);
      }
    }

    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "public/manifest.webmanifest"), "utf8")
    );
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");

    const layout = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/layout.tsx"),
      "utf8"
    );
    expect(layout).toContain('viewportFit: "cover"');
    expect(layout).toContain("appleWebApp:");
    expect(layout).toContain("/icons/apple-touch-icon.png");

    const conf = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "src-tauri/tauri.conf.json"), "utf8")
    );
    expect(conf.bundle.icon).toEqual([
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/128x128@2x.png",
      "icons/icon.ico",
    ]);
  });
});
