import { describe, expect, it } from "vitest";
import {
  CODE39_MAX_LENGTH,
  CODE39_PATTERNS,
  CODE39_QUIET_ZONE_MODULES,
  CODE39_STANDARD,
  computeCode39Bars,
  renderCode39Svg,
  validateCode39Input,
} from "@/lib/barcode-code39";

describe("ISO/IEC 16388 Code 39 lab accession barcode", () => {
  it("contains 44 unique 9-element patterns, each with exactly 3 wide and 6 narrow modules", () => {
    const entries = Object.entries(CODE39_PATTERNS);
    expect(entries).toHaveLength(44);
    const uniquePatterns = new Set(entries.map(([, p]) => p));
    expect(uniquePatterns.size).toBe(44);

    for (const [ch, pattern] of entries) {
      expect(pattern, `symbol ${ch}`).toMatch(/^[nw]{9}$/);
      const wideCount = pattern.split("").filter((c) => c === "w").length;
      const narrowCount = pattern.split("").filter((c) => c === "n").length;
      expect(wideCount, `symbol ${ch} wide count`).toBe(3);
      expect(narrowCount, `symbol ${ch} narrow count`).toBe(6);
    }
  });

  it("produces deterministic bar geometry with 10-module quiet zones and 16-module symbol stride", () => {
    const spec1 = computeCode39Bars("LAB-2026-ABCD1234");
    const spec2 = computeCode39Bars("  LAB-2026-ABCD1234  ");
    expect(spec1).toEqual(spec2);
    expect(spec1.standard).toBe(CODE39_STANDARD);
    expect(spec1.encodedValue).toBe("*LAB-2026-ABCD1234*");
    // 19 symbols (incl. start & stop) -> 19 * 5 bars = 95 bars
    expect(spec1.bars).toHaveLength(19 * 5);
    // Quiet zone left + 19 symbols * 15 modules + 18 inter-char gaps + quiet zone right
    expect(spec1.totalWidth).toBe(CODE39_QUIET_ZONE_MODULES * 2 + 19 * 15 + 18);
    expect(spec1.bars[0].x).toBe(CODE39_QUIET_ZONE_MODULES);
    const lastBar = spec1.bars[spec1.bars.length - 1];
    expect(lastBar.x + lastBar.width).toBe(spec1.totalWidth - CODE39_QUIET_ZONE_MODULES);
  });

  it("accepts boundary lengths (1 and 40) and rejects empty, overlong, lowercase, delimiter, and invalid chars", () => {
    expect(validateCode39Input("A")).toBe("A");
    const len40 = "LAB-2026-0123456789ABCDEFGHIJKLMNOPQRSTU";
    expect(len40).toHaveLength(CODE39_MAX_LENGTH);
    expect(validateCode39Input(len40)).toBe(len40);

    expect(() => validateCode39Input("")).toThrow(/empty/i);
    expect(() => validateCode39Input("   ")).toThrow(/empty/i);
    expect(() => validateCode39Input(`${len40}X`)).toThrow(/maximum length/i);
    expect(() => validateCode39Input("LAB*123")).toThrow(/reserved/i);
    expect(() => validateCode39Input("lab-2026-1")).toThrow(/unsupported/i);
    expect(() => validateCode39Input("LAB<script>")).toThrow(/unsupported/i);
    expect(() => computeCode39Bars("LAB-1", 5)).toThrow(/height/i);
    expect(() => computeCode39Bars("LAB-1", 500)).toThrow(/height/i);
  });

  it("serializes a CSP-safe SVG with crispEdges, role=img, no scripts, and no event handlers", () => {
    const svg = renderCode39Svg("LAB-2026-99A0B1C2", 48);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('aria-label="ISO/IEC 16388 Code 39 barcode for accession LAB-2026-99A0B1C2"');
    expect(svg.toLowerCase()).not.toContain("<script");
    expect(svg.toLowerCase()).not.toContain("onload");
    expect(svg.toLowerCase()).not.toContain("style=");
    expect(renderCode39Svg("LAB-2026-99A0B1C2", 48)).toBe(svg);
  });
});
