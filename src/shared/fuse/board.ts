// Fuse board rules. Pure and deterministic: the server re-runs every submitted match with the same code.
//
// A board holds pieces on a grid. Lighting a piece blasts its shape; every piece inside the blast goes off on the
// next wave. A damp piece needs blasts from two different pieces. A match lights 1 or 2 pieces (the board's `sparks`).

export type Kind = 'cracker' | 'star' | 'row' | 'col';

export interface Piece {
  x: number;
  y: number;
  k: Kind;
  /** Needs two different blasts (a lit match also sets it off). */
  damp?: boolean;
}

export interface Board {
  w: number;
  h: number;
  /** Pieces lit by one match. */
  sparks: 1 | 2;
  pieces: Piece[];
}

/** How far a star's arms reach. */
export const STAR_REACH = 3;

/** Does piece `p` blast cell (x, y)? Its own cell is not part of the blast. */
export function inBlast(p: Piece, x: number, y: number): boolean {
  if (x === p.x && y === p.y) return false;
  const dx = Math.abs(x - p.x);
  const dy = Math.abs(y - p.y);
  switch (p.k) {
    case 'cracker':
      return dx <= 1 && dy <= 1;
    case 'star':
      return (dx === 0 && dy <= STAR_REACH) || (dy === 0 && dx <= STAR_REACH);
    case 'row':
      return dy === 0;
    case 'col':
      return dx === 0;
  }
}

/** Cells blasted by `p` on the board (for drawing). */
export function blastCells(b: Board, p: Piece): [number, number][] {
  const out: [number, number][] = [];
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (inBlast(p, x, y)) out.push([x, y]);
  return out;
}

/** For each piece, the indices of the pieces its blast reaches. */
export function edges(b: Board): number[][] {
  return b.pieces.map((p) => b.pieces.flatMap((q, j) => (inBlast(p, q.x, q.y) ? [j] : [])));
}

export interface Run {
  /** Pieces going off in each wave; wave 0 is the lit pieces. */
  waves: number[][];
  /** How many pieces went off. */
  count: number;
}

/** Lights `starts` and runs the chain to the end. */
export function run(b: Board, starts: readonly number[], e: number[][] = edges(b)): Run {
  const n = b.pieces.length;
  const hits = new Uint8Array(n);
  const gone = new Uint8Array(n);
  let wave = [...new Set(starts)].filter((i) => i >= 0 && i < n);
  for (const i of wave) gone[i] = 1;
  const waves: number[][] = [];
  let count = 0;
  while (wave.length) {
    waves.push(wave);
    count += wave.length;
    const next: number[] = [];
    for (const i of wave)
      for (const j of e[i]!) {
        if (gone[j]) continue;
        hits[j]!++;
        if (hits[j]! >= (b.pieces[j]!.damp ? 2 : 1)) {
          gone[j] = 1;
          next.push(j);
        }
      }
    wave = next;
  }
  return { waves, count };
}

export interface Solution {
  /** Pieces cleared by a match on each piece alone. */
  single: number[];
  /** Every set of `sparks` pieces that clears the board (sorted index lists). */
  sweeps: number[][];
  /** Most pieces one match can clear. */
  best: number;
}

/** Tries every match. Sparks 2 tries every pair. */
export function solve(b: Board, e: number[][] = edges(b)): Solution {
  const n = b.pieces.length;
  const single = b.pieces.map((_, i) => run(b, [i], e).count);
  let best = Math.max(0, ...single);
  const sweeps: number[][] = [];
  if (b.sparks === 1) {
    single.forEach((c, i) => c === n && sweeps.push([i]));
  } else {
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const c = run(b, [i, j], e).count;
        if (c > best) best = c;
        if (c === n) sweeps.push([i, j]);
      }
  }
  return { single, sweeps, best };
}

/** Problems with a board (null = fine). */
export function checkBoard(b: Board): string | null {
  if (!(b.w >= 3 && b.w <= 12 && b.h >= 3 && b.h <= 14)) return 'size';
  if (b.sparks !== 1 && b.sparks !== 2) return 'sparks';
  const seen = new Set<number>();
  for (const p of b.pieces) {
    if (!Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x < 0 || p.y < 0 || p.x >= b.w || p.y >= b.h) return 'cell';
    if (!['cracker', 'star', 'row', 'col'].includes(p.k)) return 'kind';
    const c = p.y * b.w + p.x;
    if (seen.has(c)) return 'overlap';
    seen.add(c);
  }
  return b.pieces.length >= 2 ? null : 'pieces';
}

/** Short stable key, for spotting repeated boards. */
export const boardKey = (b: Board): string =>
  `${b.w}x${b.h}s${b.sparks}:` +
  [...b.pieces]
    .sort((p, q) => p.y - q.y || p.x - q.x)
    .map((p) => `${p.x}.${p.y}${p.k[0]}${p.k === 'col' ? 'l' : ''}${p.damp ? 'd' : ''}`)
    .join(',');
