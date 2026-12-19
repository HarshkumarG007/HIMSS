/**
 * Dependency-free ISO/IEC 18004 QR Code Generator (Byte mode, ECC Level L, Versions 1–6).
 * Generates pure SVG markup locally with ZERO external network calls or third-party QR APIs,
 * preventing opaque tracking-code leakage and satisfying strict CSP (`ADR-028`).
 */

// GF(256) log/antilog tables with primitive polynomial 0x11d
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = rsGeneratorPoly(eccLen);
  const rem = new Uint8Array(eccLen);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

interface VersionSpec {
  version: number;
  size: number;
  dataBytes: number;
  eccBytesPerBlock: number;
  blocks: number;
  align: number[];
}

// ISO/IEC 18004 ECC Level L specs (Versions 1..6; supports up to 134 UTF-8 bytes)
const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, size: 21, dataBytes: 19, eccBytesPerBlock: 7, blocks: 1, align: [] },
  { version: 2, size: 25, dataBytes: 34, eccBytesPerBlock: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 55, eccBytesPerBlock: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 80, eccBytesPerBlock: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, dataBytes: 108, eccBytesPerBlock: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, dataBytes: 136, eccBytesPerBlock: 18, blocks: 2, align: [6, 34] },
];

// Precomputed BCH(15,5) format strings for ECC-L (01) masked with 0x5412 (mask 0..7)
const FORMAT_BITS_L: readonly number[] = [
  0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
];

function selectVersion(payloadLen: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    // 4-bit mode + 8-bit length + payload + up to 4-bit terminator
    const capacity = spec.dataBytes - 2;
    if (payloadLen <= capacity) return spec;
  }
  throw new Error(`QR payload length ${payloadLen} exceeds Version 6 ECC-L capacity (134 bytes)`);
}

function encodeCodewords(payload: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  const maxDataBits = spec.dataBytes * 8;
  const terminator = Math.min(4, maxDataBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataBytes);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i * 8 + j];
    data[i] = byte;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataBytes; i++, p++) {
    data[i] = padBytes[p & 1];
  }

  // Split into RS blocks and interleave
  const blockSize = spec.dataBytes / spec.blocks;
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, spec.eccBytesPerBlock));
  }

  const out: number[] = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.eccBytesPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(eccBlocks[b][i]);
  }
  return new Uint8Array(out);
}

export interface QrMatrix {
  version: number;
  size: number;
  modules: boolean[][];
}

function buildBaseMatrix(spec: VersionSpec): { modules: boolean[][]; reserved: boolean[][] } {
  const n = spec.size;
  const modules = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const reserved = Array.from({ length: n }, () => Array<boolean>(n).fill(false));

  const set = (r: number, c: number, dark: boolean) => {
    modules[r][c] = dark;
    reserved[r][c] = true;
  };

  const placeFinder = (tr: number, tc: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const border = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        set(r, c, border || center);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          set(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Reserve format info strips & dark module
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][n - 1 - i] = true;
    reserved[n - 1 - i][8] = true;
  }
  set(n - 8, 8, true);

  return { modules, reserved };
}

function applyMask(base: boolean[][], reserved: boolean[][], maskId: number): boolean[][] {
  const n = base.length;
  const out = base.map((row) => [...row]);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (reserved[r][c]) continue;
      let flip = false;
      switch (maskId) {
        case 0:
          flip = (r + c) % 2 === 0;
          break;
        case 1:
          flip = r % 2 === 0;
          break;
        case 2:
          flip = c % 3 === 0;
          break;
        case 3:
          flip = (r + c) % 3 === 0;
          break;
        case 4:
          flip = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
          break;
        case 5:
          flip = ((r * c) % 2) + ((r * c) % 3) === 0;
          break;
        case 6:
          flip = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
          break;
        case 7:
          flip = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
          break;
      }
      if (flip) out[r][c] = !out[r][c];
    }
  }
  return out;
}

function writeFormatInfo(modules: boolean[][], maskId: number): void {
  const n = modules.length;
  const bits = FORMAT_BITS_L[maskId];
  for (let i = 0; i < 6; i++) modules[8][i] = Boolean((bits >> (14 - i)) & 1);
  modules[8][7] = Boolean((bits >> 8) & 1);
  modules[8][8] = Boolean((bits >> 7) & 1);
  modules[7][8] = Boolean((bits >> 6) & 1);
  for (let i = 0; i < 6; i++) modules[5 - i][8] = Boolean((bits >> (5 - i)) & 1);

  for (let i = 0; i < 7; i++) modules[n - 1 - i][8] = Boolean((bits >> (14 - i)) & 1);
  for (let i = 0; i < 8; i++) modules[8][n - 8 + i] = Boolean((bits >> (7 - i)) & 1);
}

function penaltyScore(m: boolean[][]): number {
  const n = m.length;
  let score = 0;
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (m[r][c] === m[r][c - 1]) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (m[r][c] === m[r - 1][c]) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
    }
  }
  return score;
}

export function encodeQrMatrix(text: string): QrMatrix {
  const payload = new TextEncoder().encode(text);
  const spec = selectVersion(payload.length);
  const codewords = encodeCodewords(payload, spec);
  const { modules, reserved } = buildBaseMatrix(spec);

  const n = spec.size;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = right + dc;
        if (reserved[r][c]) continue;
        if (bitIdx < totalBits) {
          const byte = codewords[bitIdx >> 3];
          modules[r][c] = Boolean((byte >> (7 - (bitIdx & 7))) & 1);
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestMatrix = modules;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMask(modules, reserved, mask);
    writeFormatInfo(candidate, mask);
    const score = penaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }
  void bestMask;
  return { version: spec.version, size: n, modules: bestMatrix };
}

/**
 * Converts a QR code matrix into a compact `<path>` data string (`M...h1v1h-1z`)
 * suitable for inline React `<svg viewBox="0 0 N N">` rendering with zero inline styles.
 */
export function buildQrSvgPath(text: string, quietZone = 2): { viewBoxSize: number; path: string } {
  const qr = encodeQrMatrix(text);
  const viewBoxSize = qr.size + quietZone * 2;
  const parts: string[] = [];
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        parts.push(`M${c + quietZone} ${r + quietZone}h1v1h-1z`);
      }
    }
  }
  return { viewBoxSize, path: parts.join("") };
}
