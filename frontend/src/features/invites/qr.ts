/**
 * Encodeur QR code minimal, sans dépendance (ISO/IEC 18004) : mode octet (UTF-8),
 * versions 1 à 10, correction d'erreur L ou M, choix du masque par pénalités.
 * Suffisant pour un lien d'invitation (≈ 60 caractères -> version 4 en M).
 *
 *   const qr = encodeQr('https://courses.argeneo.fr/bienvenue?invitation=ABCD234567');
 *   qr.size; qr.modules[row][col] // true = module sombre
 */

export type QrEcLevel = 'L' | 'M';

export interface QrCode {
  version: number;
  size: number;
  ecLevel: QrEcLevel;
  mask: number;
  /** modules[ligne][colonne] : true = sombre. */
  modules: boolean[][];
}

/** [codewords de correction par bloc, [nombre de blocs, codewords de données par bloc][]] (versions 1–10). */
const BLOCKS: Record<QrEcLevel, [number, [number, number][]][]> = {
  L: [
    [7, [[1, 19]]],
    [10, [[1, 34]]],
    [15, [[1, 55]]],
    [20, [[1, 80]]],
    [26, [[1, 108]]],
    [18, [[2, 68]]],
    [20, [[2, 78]]],
    [24, [[2, 97]]],
    [30, [[2, 116]]],
    [18, [[2, 68], [2, 69]]],
  ],
  M: [
    [10, [[1, 16]]],
    [16, [[1, 28]]],
    [26, [[1, 44]]],
    [18, [[2, 32]]],
    [24, [[2, 43]]],
    [16, [[4, 27]]],
    [18, [[4, 31]]],
    [22, [[2, 38], [2, 39]]],
    [22, [[3, 36], [2, 37]]],
    [26, [[4, 43], [1, 44]]],
  ],
};

const ALIGNMENT: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

/** Bits du niveau de correction dans l'information de format. */
const EC_FORMAT_BITS: Record<QrEcLevel, number> = { L: 1, M: 0 };

// --- Corps de Galois GF(256), polynôme primitif x^8 + x^4 + x^3 + x^2 + 1 ------------------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

/** Polynôme générateur de degré n (coefficients du terme de plus haut degré au plus bas, sans le 1 de tête). */
function generator(n: number): number[] {
  let poly = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly.slice(1);
}

/** Reed-Solomon : reste de la division du message par le générateur. */
function reedSolomon(data: number[], ecCount: number): number[] {
  const gen = generator(ecCount);
  const rem = new Array<number>(ecCount).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift()!;
    rem.push(0);
    for (let i = 0; i < ecCount; i++) rem[i] ^= gfMul(gen[i], factor);
  }
  return rem;
}

function utf8(text: string): number[] {
  return Array.from(new TextEncoder().encode(text));
}

function dataCapacity(version: number, ec: QrEcLevel): number {
  return BLOCKS[ec][version - 1][1].reduce((s, [count, size]) => s + count * size, 0);
}

/** Codewords finaux (données + correction, entrelacés) pour une version donnée. */
function buildCodewords(bytes: number[], version: number, ec: QrEcLevel): number[] {
  const capacity = dataCapacity(version, ec);
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4); // mode octet
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, capacity * 8 - bits.length)); // terminateur
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  const [ecCount, groups] = BLOCKS[ec][version - 1];
  const blocks: { data: number[]; ec: number[] }[] = [];
  let offset = 0;
  for (const [count, size] of groups) {
    for (let i = 0; i < count; i++) {
      const chunk = data.slice(offset, offset + size);
      offset += size;
      blocks.push({ data: chunk, ec: reedSolomon(chunk, ecCount) });
    }
  }
  const out: number[] = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  for (let i = 0; i < ecCount; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

class Matrix {
  readonly modules: boolean[][];
  readonly reserved: boolean[][];
  constructor(readonly size: number) {
    this.modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    this.reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  }
  fn(row: number, col: number, dark: boolean) {
    this.modules[row][col] = dark;
    this.reserved[row][col] = true;
  }
}

function drawFunctionPatterns(m: Matrix, version: number) {
  const n = m.size;
  // Motifs de repérage + séparateurs.
  for (const [r0, c0] of [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ]) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const row = r0 + r;
        const col = c0 + c;
        if (row < 0 || row >= n || col < 0 || col >= n) continue;
        const inRing = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6);
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        m.fn(row, col, inRing || inCore);
      }
    }
  }
  // Lignes de synchronisation.
  for (let i = 8; i < n - 8; i++) {
    m.fn(6, i, i % 2 === 0);
    m.fn(i, 6, i % 2 === 0);
  }
  // Motifs d'alignement.
  const pos = ALIGNMENT[version - 1];
  for (const r of pos) {
    for (const c of pos) {
      if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) m.fn(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
  }
  // Emplacements réservés (format, version), remplis ensuite.
  drawFormat(m, 'M', 0);
  if (version >= 7) drawVersion(m, version);
}

function drawFormat(m: Matrix, ec: QrEcLevel, mask: number) {
  const n = m.size;
  const data = (EC_FORMAT_BITS[ec] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  // Première copie, autour du repère en haut à gauche (row, col).
  for (let i = 0; i <= 5; i++) m.fn(i, 8, bit(i));
  m.fn(7, 8, bit(6));
  m.fn(8, 8, bit(7));
  m.fn(8, 7, bit(8));
  for (let i = 9; i < 15; i++) m.fn(8, 14 - i, bit(i));
  // Seconde copie : en haut à droite et en bas à gauche.
  for (let i = 0; i < 8; i++) m.fn(8, n - 1 - i, bit(i));
  for (let i = 8; i < 15; i++) m.fn(n - 15 + i, 8, bit(i));
  m.fn(n - 8, 8, true); // module toujours sombre
}

function drawVersion(m: Matrix, version: number) {
  const n = m.size;
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = n - 11 + (i % 3);
    const b = Math.floor(i / 3);
    m.fn(b, a, dark);
    m.fn(a, b, dark);
  }
}

function drawCodewords(m: Matrix, codewords: number[]) {
  const n = m.size;
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? n - 1 - vert : vert;
        if (m.reserved[row][col]) continue;
        if (i < codewords.length * 8) {
          m.modules[row][col] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
      }
    }
  }
}

function applyMask(m: Matrix, mask: number): boolean[][] {
  return m.modules.map((line, row) => line.map((dark, col) => (m.reserved[row][col] ? dark : dark !== maskBit(mask, row, col))));
}

/** Pénalités (règles 1 à 4 de la norme) : plus bas = plus lisible. */
function penalty(grid: boolean[][]): number {
  const n = grid.length;
  let score = 0;
  const lines: boolean[][] = [...grid, ...grid[0].map((_, c) => grid.map((line) => line[c]))];
  const finder = [true, false, true, true, true, false, true];
  for (const line of lines) {
    // Règle 1 : suites de 5 modules identiques ou plus.
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    // Règle 3 : motif 1:1:3:1:1 bordé de 4 modules clairs.
    for (let i = 0; i + 7 <= n; i++) {
      if (!finder.every((v, k) => line[i + k] === v)) continue;
      const lightBefore = [1, 2, 3, 4].every((k) => i - k < 0 || !line[i - k]);
      const lightAfter = [0, 1, 2, 3].every((k) => i + 7 + k >= n || !line[i + 7 + k]);
      if (lightBefore || lightAfter) score += 40;
    }
  }
  // Règle 2 : blocs 2×2 de même couleur.
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r][c];
      if (grid[r][c + 1] === v && grid[r + 1][c] === v && grid[r + 1][c + 1] === v) score += 3;
    }
  }
  // Règle 4 : équilibre sombre / clair.
  const dark = grid.reduce((s, line) => s + line.filter(Boolean).length, 0);
  score += Math.floor(Math.abs((dark * 20) / (n * n) - 10)) * 10;
  return score;
}

/**
 * Encode un texte (UTF-8). `mask` force un masque (tests) ; sinon le plus lisible est choisi.
 * Lève une erreur si le texte dépasse la capacité de la version 10.
 */
export function encodeQr(text: string, options: { ecLevel?: QrEcLevel; minVersion?: number; mask?: number } = {}): QrCode {
  const ec = options.ecLevel ?? 'M';
  const bytes = utf8(text);
  let version = Math.max(1, options.minVersion ?? 1);
  while (version <= 10) {
    const headerBits = 4 + (version < 10 ? 8 : 16);
    if (headerBits + bytes.length * 8 <= dataCapacity(version, ec) * 8) break;
    version++;
  }
  if (version > 10) throw new Error('Texte trop long pour un QR code.');

  const size = version * 4 + 17;
  const matrix = new Matrix(size);
  drawFunctionPatterns(matrix, version);
  drawCodewords(matrix, buildCodewords(bytes, version, ec));

  const candidates = options.mask !== undefined ? [options.mask] : [0, 1, 2, 3, 4, 5, 6, 7];
  let best: { mask: number; grid: boolean[][]; score: number } | null = null;
  for (const mask of candidates) {
    drawFormat(matrix, ec, mask);
    const grid = applyMask(matrix, mask);
    const score = candidates.length > 1 ? penalty(grid) : 0;
    if (!best || score < best.score) best = { mask, grid, score };
  }
  return { version, size, ecLevel: ec, mask: best!.mask, modules: best!.grid };
}

/** Chemin SVG (un carré par module sombre), coordonnées en modules, marge `quiet` incluse. */
export function qrPath(qr: QrCode, quiet = 4): string {
  const parts: string[] = [];
  qr.modules.forEach((line, row) => {
    line.forEach((dark, col) => {
      if (dark) parts.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
    });
  });
  return parts.join('');
}
