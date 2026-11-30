// Seeded kit generator. Same seed and band -> same kit, on every machine.

import { MAX_POS, type Kit } from './kit';
import { difficulty, kitKey, makeSolver, solve, type Difficulty, type Solution } from './solve';

export interface Band {
  name: string;
  pieces: number;
  /** Hook count per bar; total = pieces + bars - 1. */
  hooks: number[];
  /** Inclusive range for K, the number of ways. */
  K: [number, number];
  /** Inclusive range for the balanced share (K / hangings). */
  share: [number, number];
  /** Require the sub-mobile-for-piece swap. */
  swap: boolean;
}

/** Index = UTC weekday (0 = Sunday). First guesses; the calibration report retunes K and share. */
export const BANDS: readonly Band[] = [
  { name: 'Sun', pieces: 7, hooks: [3, 3, 2, 2], K: [3, 6], share: [0, 0.02], swap: true },
  { name: 'Mon', pieces: 4, hooks: [3, 2], K: [2, 4], share: [0, 0.2], swap: false },
  { name: 'Tue', pieces: 5, hooks: [3, 3], K: [2, 5], share: [0, 0.1], swap: false },
  { name: 'Wed', pieces: 5, hooks: [3, 2, 2], K: [3, 5], share: [0, 0.05], swap: false },
  { name: 'Thu', pieces: 6, hooks: [3, 3, 2], K: [3, 5], share: [0, 0.03], swap: false },
  { name: 'Fri', pieces: 6, hooks: [3, 2, 2, 2], K: [3, 6], share: [0, 0.03], swap: true },
  { name: 'Sat', pieces: 7, hooks: [3, 3, 3], K: [3, 6], share: [0, 0.02], swap: true },
];

/** mulberry32 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a, for turning a date string into a seed. */
export function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const POS = [...Array(2 * MAX_POS + 1).keys()].map((x) => x - MAX_POS).filter((x) => x !== 0);

/** Hook sets by hook count: ascending positions in -4..4, no 0, at least one hook on each side. */
export const HOOK_SETS: Record<number, number[][]> = { 2: [], 3: [] };
for (let a = 0; a < POS.length; a++)
  for (let b = a + 1; b < POS.length; b++) {
    if (POS[a]! < 0 && POS[b]! > 0) HOOK_SETS[2]!.push([POS[a]!, POS[b]!]);
    for (let c = b + 1; c < POS.length; c++)
      if (POS[a]! < 0 && POS[c]! > 0) HOOK_SETS[3]!.push([POS[a]!, POS[b]!, POS[c]!]);
  }

export interface Generated {
  kit: Kit;
  sol: Solution;
  diff: Difficulty;
  score: number;
  tries: number;
}

function interest(kit: Kit, d: Difficulty): number {
  const weights = new Set(kit.pieces).size;
  const spread = new Set(kit.bars.flat().map(Math.abs)).size;
  return 3 * Math.min(d.topVariety, 4) + weights + spread + (d.swapAha ? 2 : 0);
}

export interface GenerateOptions {
  /** kitKey()s to avoid (recent days). */
  avoid?: Set<string>;
  /** Stop after this many sampled kits. */
  maxTries?: number;
  /** Pick the best of this many passing candidates. */
  candidates?: number;
  /** Shared solver memo (speeds up a whole pack). */
  solver?: ReturnType<typeof makeSolver>;
  /** Shared ways-only solver (`makeSolver({ count: false })`) that rejects most kits before the full solve. */
  quick?: ReturnType<typeof makeSolver>;
}

export function sampleKit(r: () => number, band: Band): Kit {
  const pieces = Array.from({ length: band.pieces }, () => 1 + Math.floor(r() * 6)).sort((a, b) => a - b);
  const bars = band.hooks.map((n) => {
    const sets = HOOK_SETS[n]!;
    return [...sets[Math.floor(r() * sets.length)]!];
  });
  return { pieces, bars };
}

export function passes(kit: Kit, d: Difficulty, band: Band): boolean {
  if (new Set(kit.pieces).size === 1) return false;
  if (d.K < band.K[0] || d.K > band.K[1]) return false;
  if (d.share < band.share[0] || d.share > band.share[1]) return false;
  if (band.swap && !d.swapAha) return false;
  return true;
}

/** Deterministic: the same seed, band and options give the same kit. Null if nothing passed within maxTries. */
export function generate(seed: number, band: Band, opts: GenerateOptions = {}): Generated | null {
  const r = rng(seed);
  const solver = opts.solver ?? makeSolver();
  const quick = opts.quick ?? makeSolver({ count: false });
  const want = opts.candidates ?? 8;
  const maxTries = opts.maxTries ?? 4000;
  let best: Generated | null = null;
  let found = 0;
  let tries = 0;
  while (tries < maxTries && found < want) {
    tries++;
    const kit = sampleKit(r, band);
    if (opts.avoid?.has(kitKey(kit))) continue;
    const K = solve(kit, quick).ways.length;
    if (K < band.K[0] || K > band.K[1]) continue;
    const sol = solve(kit, solver);
    const diff = difficulty(sol);
    if (!passes(kit, diff, band)) continue;
    found++;
    const score = interest(kit, diff);
    if (!best || score > best.score) best = { kit, sol, diff, score, tries };
  }
  if (best) best.tries = tries;
  return best;
}

/** The band for a puzzle date (YYYY-MM-DD, UTC). */
export function bandFor(date: string): Band {
  return BANDS[new Date(date + 'T00:00:00Z').getUTCDay()]!;
}
