// Fuse daily board generator. Constructive growth keeps one chain that sweeps the board, then the band limits
// (winners, traps, damp, rockets, spectacle) are checked by brute force with solve(). Deterministic per seed.

import { hashSeed, rng } from '../engine/generate';
import { edges, inBlast, run, solve, type Board, type Kind, type Piece, type Solution } from './board';

export const W = 7;
export const H = 9;

export interface FuseBand {
  name: string;
  n: [number, number];
  sparks: 1 | 2;
  /** Row + col rockets on the board. */
  rockets: [number, number];
  damp: [number, number];
  /** Most winning matches (single pieces, or pairs when sparks is 2). */
  maxWinners: number;
  unique?: boolean;
  /** The piece with the biggest blast is not a winner. */
  trap?: boolean;
  /** Sparks 2: no single piece clears the board alone. */
  noSingle?: boolean;
  /** Fewest waves in the first winning match (spectacle). */
  minWaves: number;
  /** Median pieces a single-piece match clears, as a share of the board (sparks 2: both sparks must matter). */
  maxMedian: number;
  /** Most pieces no blast reaches (each one is a forced spark). */
  maxForced?: number;
}

/** Index = UTC weekday, 0 = Sunday. */
export const FUSE_BANDS: readonly FuseBand[] = [
  { name: 'Sun', n: [24, 28], sparks: 2, rockets: [2, 3], damp: [2, 4], maxWinners: 2, noSingle: true, minWaves: 6, maxMedian: 0.7, maxForced: 1 },
  { name: 'Mon', n: [10, 12], sparks: 1, rockets: [0, 0], damp: [0, 0], maxWinners: 3, minWaves: 4, maxMedian: 0.4 },
  { name: 'Tue', n: [13, 15], sparks: 1, rockets: [0, 1], damp: [0, 0], maxWinners: 2, minWaves: 5, maxMedian: 0.4 },
  { name: 'Wed', n: [15, 18], sparks: 1, rockets: [1, 2], damp: [0, 0], maxWinners: 2, trap: true, minWaves: 5, maxMedian: 0.4 },
  { name: 'Thu', n: [18, 21], sparks: 1, rockets: [1, 3], damp: [0, 0], maxWinners: 1, unique: true, trap: true, minWaves: 6, maxMedian: 0.4 },
  { name: 'Fri', n: [18, 22], sparks: 1, rockets: [1, 3], damp: [2, 3], maxWinners: 1, unique: true, minWaves: 6, maxMedian: 0.4 },
  { name: 'Sat', n: [20, 24], sparks: 2, rockets: [1, 3], damp: [0, 0], maxWinners: 3, noSingle: true, minWaves: 5, maxMedian: 0.7, maxForced: 1 },
];

export const bandForDate = (date: string): FuseBand => FUSE_BANDS[new Date(date + 'T00:00:00Z').getUTCDay()]!;

export interface FuseGenerated {
  board: Board;
  /** Winning matches (piece index lists). */
  sweeps: number[][];
  /** Most pieces one match clears. */
  best: number;
  /** Median pieces cleared by a single-piece match. */
  median: number;
  /** Waves in the first winning match. */
  waves: number;
  tries: number;
}

const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: () => number, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;

/** One growth attempt: every piece sits in the blast of an earlier one, so the sources light everything. */
function grow(r: () => number, band: FuseBand): Board | null {
  const n = int(r, band.n[0], band.n[1]);
  const rockets = int(r, band.rockets[0], band.rockets[1]);
  const order: Kind[] = [];
  for (let i = 0; i < n; i++) order.push(r() < 0.55 ? 'cracker' : 'star');
  // Rockets sit in random slots after the first three pieces, so the chain has to reach them.
  for (let i = 0; i < rockets; i++) order[int(r, Math.min(3, n - 1), n - 1)] = r() < 0.5 ? 'row' : 'col';
  const taken = new Set<number>();
  const pieces: Piece[] = [];
  const put = (x: number, y: number, k: Kind) => {
    taken.add(y * W + x);
    pieces.push({ x, y, k });
  };
  for (let s = 0; s < band.sparks; s++) {
    for (let t = 0; t < 20; t++) {
      const x = int(r, 0, W - 1);
      const y = int(r, 0, H - 1);
      if (taken.has(y * W + x)) continue;
      put(x, y, order[s] === 'row' || order[s] === 'col' ? 'star' : order[s]!);
      break;
    }
  }
  if (pieces.length < band.sparks) return null;
  while (pieces.length < n) {
    const k = order[pieces.length]!;
    let placed = false;
    for (let t = 0; t < 30 && !placed; t++) {
      const parent = r() < 0.7 ? pieces[Math.max(0, pieces.length - 1 - int(r, 0, 2))]! : pick(r, pieces);
      const free: [number, number][] = [];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) if (!taken.has(y * W + x) && inBlast(parent, x, y)) free.push([x, y]);
      if (!free.length) continue;
      let cells = free;
      if (r() < 0.7) {
        // Prefer cells that few other pieces touch (either way), so chains stay long and winners stay few.
        const probe: Piece = { x: 0, y: 0, k };
        const score = ([x, y]: [number, number]) => {
          probe.x = x;
          probe.y = y;
          let s = 0;
          for (const q of pieces) if (inBlast(q, x, y)) s++;
          for (const q of pieces) if (inBlast(probe, q.x, q.y)) s++;
          return s;
        };
        const sc = free.map(score);
        const lo = Math.min(...sc);
        cells = free.filter((_, i) => sc[i]! <= lo + 1);
      }
      const [x, y] = pick(r, cells);
      put(x, y, k);
      placed = true;
    }
    if (!placed) return null;
  }
  // Damp pieces: never a source, never a rocket (keeps the chain readable).
  const dampN = int(r, band.damp[0], band.damp[1]);
  const cand = pieces.map((_, i) => i).filter((i) => i >= band.sparks && pieces[i]!.k !== 'row' && pieces[i]!.k !== 'col');
  for (let d = 0; d < dampN && cand.length; d++) pieces[cand.splice(int(r, 0, cand.length - 1), 1)[0]!]!.damp = true;
  return { w: W, h: H, sparks: band.sparks, pieces };
}

const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s[s.length >> 1]! + s[(s.length - 1) >> 1]!) / 2 : 0;
};

/** Does a solved board meet the band? */
export function meets(b: Board, band: FuseBand, sol: Solution, e: number[][]): boolean {
  const n = b.pieces.length;
  const rk = b.pieces.filter((p) => p.k === 'row' || p.k === 'col').length;
  const dp = b.pieces.filter((p) => p.damp).length;
  if (n < band.n[0] || n > band.n[1]) return false;
  if (rk < band.rockets[0] || rk > band.rockets[1] || dp < band.damp[0] || dp > band.damp[1]) return false;
  if (!sol.sweeps.length || sol.sweeps.length > band.maxWinners) return false;
  if (band.unique && sol.sweeps.length !== 1) return false;
  if (band.noSingle && sol.single.some((c) => c === n)) return false;
  if (median(sol.single) > band.maxMedian * n) return false;
  if (band.maxForced !== undefined) {
    const hit = new Set(e.flat());
    if (n - hit.size > band.maxForced) return false;
  }
  if (band.trap) {
    const big = Math.max(...e.map((x) => x.length));
    const winners = new Set(sol.sweeps.flat());
    if (e.some((x, i) => x.length === big && winners.has(i))) return false;
  }
  return run(b, sol.sweeps[0]!, e).waves.length >= band.minWaves;
}

export function generateFuse(seed: number, band: FuseBand, maxTries = 400000): FuseGenerated | null {
  const r = rng(seed);
  for (let tries = 1; tries <= maxTries; tries++) {
    const b = grow(r, band);
    if (!b) continue;
    const e = edges(b);
    const sol = solve(b, e);
    if (!meets(b, band, sol, e)) continue;
    return {
      board: b,
      sweeps: sol.sweeps,
      best: sol.best,
      median: median(sol.single),
      waves: run(b, sol.sweeps[0]!, e).waves.length,
      tries,
    };
  }
  return null;
}

export const seedFor = (date: string): number => hashSeed('fuse:' + date);
