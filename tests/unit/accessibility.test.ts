import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function collectPageFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectPageFiles(full));
    } else if (entry.name === "page.tsx") {
      results.push(full);
    }
  }
  return results;
}

describe("WCAG 2.2 AA static accessibility & semantic gates", () => {
  const appDir = path.join(process.cwd(), "src", "app");
  const pages = collectPageFiles(appDir);

  it("binds every <label> tag with an explicit htmlFor attribute matching a control id", () => {
    const loginForm = path.join(process.cwd(), "src", "components", "LoginForm.tsx");
    for (const filePath of [...pages, loginForm]) {
      const source = fs.readFileSync(filePath, "utf8");
      const labelTags = source.match(/<label\b[^>]*>/g) ?? [];
      for (const tag of labelTags) {
        const match = tag.match(/htmlFor="([^"]+)"/);
        expect(
          match,
          `Missing htmlFor on <label> in ${path.relative(process.cwd(), filePath)}: ${tag}`
        ).not.toBeNull();
        const targetId = match![1];
        expect(
          source.includes(`id="${targetId}"`),
          `Missing matching id="${targetId}" in ${path.relative(process.cwd(), filePath)}`
        ).toBe(true);
      }
    }
  });

  it("marks every client error alert banner with role='alert' and removes bare Loading paragraphs in dashboard pages", () => {
    const dashboardPages = pages.filter((p) =>
      p.includes(`${path.sep}(dashboard)${path.sep}`)
    );
    for (const filePath of dashboardPages) {
      const source = fs.readFileSync(filePath, "utf8");
      if (source.includes("{error &&")) {
        expect(
          source.includes('role="alert"'),
          `Missing role="alert" on error banner in ${path.relative(process.cwd(), filePath)}`
        ).toBe(true);
      }
      expect(
        /<p[^>]*>\s*Loading\b/.test(source),
        `Found bare <p>Loading...</p> instead of <SkeletonTable /> in ${path.relative(process.cwd(), filePath)}`
      ).toBe(false);
    }
  });

  it("maintains required ARIA landmarks on shared shell, skeleton, and dialog components", () => {
    const componentsDir = path.join(process.cwd(), "src", "components");
    const appShell = fs.readFileSync(path.join(componentsDir, "AppShell.tsx"), "utf8");
    const modal = fs.readFileSync(path.join(componentsDir, "ConfirmModal.tsx"), "utf8");
    const skeleton = fs.readFileSync(
      path.join(componentsDir, "LoadingSkeleton.tsx"),
      "utf8"
    );

    expect(appShell).toContain('href="#main-content"');
    expect(appShell).toContain('id="main-content"');
    expect(modal).toContain('role="dialog"');
    expect(modal).toContain('aria-modal="true"');
    expect(modal).toContain('aria-describedby="confirm-modal-description"');
    expect(modal).toContain("Escape");
    expect(modal).toContain('"Tab"');
    expect(skeleton).toContain('role="status"');
    expect(skeleton).toContain('aria-busy="true"');

    // Every table header <th> across dashboard views must carry explicit scope="col"
    const dashboardPages = pages.filter((p) =>
      p.includes(`${path.sep}(dashboard)${path.sep}`)
    );
    for (const filePath of dashboardPages) {
      const source = fs.readFileSync(filePath, "utf8");
      const rawThs = source.match(/<th\b[^>]*>/g) ?? [];
      for (const th of rawThs) {
        expect(
          th.includes('scope="col"'),
          `Missing scope="col" on <th> in ${path.relative(process.cwd(), filePath)}: ${th}`
        ).toBe(true);
      }
    }
  });
});
