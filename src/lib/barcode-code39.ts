/**
 * Deterministic, zero-dependency ISO/IEC 16388 Code 39 barcode generator.
 *
 * Scope & Safety Notice:
 *  - Intended strictly for printing human-verifiable laboratory accession identifiers
 *    (e.g. `LAB-2026-ABCD1234`) in a form readable by standard 1D hospital barcode scanners.
 *  - Does NOT verify specimen identity, physical chain-of-custody, or diagnostic accuracy.
 *  - Pure bar geometry (`computeCode39Bars`) allows safe JSX `<svg><rect /></svg>` rendering
 *    with zero `dangerouslySetInnerHTML` and full strict-CSP compatibility.
 */

export const CODE39_STANDARD = "ISO/IEC 16388 Code 39" as const;
export const CODE39_MAX_LENGTH = 40;
export const CODE39_WIDE_RATIO = 3;
export const CODE39_QUIET_ZONE_MODULES = 10;

// 9-element bar/space sequences (even index = bar, odd index = space).
// Every symbol contains exactly 3 wide ('w') and 6 narrow ('n') elements.
export const CODE39_PATTERNS: Readonly<Record<string, string>> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  $: "nwnwnwnnn",
  "/": "nwnwnnnwn",
  "+": "nwnnnwnwn",
  "%": "nnnwnwnwn",
  "*": "nwnnwnwnn",
};

const VALID_CODE39_RE = /^[A-Z0-9\-. $/+%]+$/;

export interface Code39Bar {
  x: number;
  width: number;
}

export interface Code39BarcodeSpec {
  standard: typeof CODE39_STANDARD;
  value: string;
  encodedValue: string;
  bars: Code39Bar[];
  totalWidth: number;
  height: number;
  quietZoneModules: number;
}

export function validateCode39Input(raw: string): string {
  if (typeof raw !== "string") {
    throw new Error("Code 39 input must be a string.");
  }
  const value = raw.trim();
  if (value.length === 0) {
    throw new Error("Code 39 input must not be empty.");
  }
  if (value.length > CODE39_MAX_LENGTH) {
    throw new Error(`Code 39 input exceeds maximum length of ${CODE39_MAX_LENGTH} characters.`);
  }
  if (value.includes("*")) {
    throw new Error("Code 39 input must not contain the reserved '*' start/stop delimiter.");
  }
  if (!VALID_CODE39_RE.test(value)) {
    throw new Error(
      "Code 39 input contains unsupported characters. Allowed: A-Z, 0-9, -, ., space, $, /, +, %."
    );
  }
  return value;
}

export function computeCode39Bars(raw: string, height = 44): Code39BarcodeSpec {
  const value = validateCode39Input(raw);
  if (!Number.isFinite(height) || height < 16 || height > 200) {
    throw new Error("Barcode height must be between 16 and 200 units.");
  }

  const encodedValue = `*${value}*`;
  const bars: Code39Bar[] = [];
  let cursor = CODE39_QUIET_ZONE_MODULES;

  for (let i = 0; i < encodedValue.length; i += 1) {
    const ch = encodedValue[i];
    const pattern = CODE39_PATTERNS[ch];
    if (!pattern) {
      throw new Error(`Unsupported Code 39 character: ${ch}`);
    }
    for (let j = 0; j < pattern.length; j += 1) {
      const width = pattern[j] === "w" ? CODE39_WIDE_RATIO : 1;
      if (j % 2 === 0) {
        bars.push({ x: cursor, width });
      }
      cursor += width;
    }
    // Single narrow inter-character gap between adjacent symbols (not after stop '*').
    if (i < encodedValue.length - 1) {
      cursor += 1;
    }
  }

  const totalWidth = cursor + CODE39_QUIET_ZONE_MODULES;
  return {
    standard: CODE39_STANDARD,
    value,
    encodedValue,
    bars,
    totalWidth,
    height,
    quietZoneModules: CODE39_QUIET_ZONE_MODULES,
  };
}

function escapeXml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Pure string SVG serializer for tests / server-side print utilities.
 * React views should prefer `<LabAccessionBarcode />` JSX rendering directly.
 */
export function renderCode39Svg(raw: string, height = 44): string {
  const spec = computeCode39Bars(raw, height);
  const label = escapeXml(`${spec.standard} barcode for accession ${spec.value}`);
  const rects = spec.bars
    .map((bar) => `<rect x="${bar.x}" y="0" width="${bar.width}" height="${spec.height}" fill="#000000" />`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}" viewBox="0 0 ${spec.totalWidth} ${spec.height}" shape-rendering="crispEdges"><rect x="0" y="0" width="${spec.totalWidth}" height="${spec.height}" fill="#ffffff" />${rects}</svg>`;
}
