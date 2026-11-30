// Canonical form of a design, and the solver that lists every balanced design of a kit.
//
// Canon: a piece is `p<weight>`; a bar is `b[<hooks>](<pos>:<child>,...)` in hook order. Equal-weight pieces and identical
// bars are interchangeable by construction. A bar with a mirror-symmetric hook set is deduped under flipping: its entries
// are sorted, and the smaller of the sorted and the flipped-sorted lists is kept.

import { barKey, isSymmetric, type Design, type Item, type Kit } from './kit';

function barCanon(hooks: readonly number[], kids: readonly string[], flips: boolean): string {
  let body = hooks.map((x, j) => x + ':' + kids[j]).join(',');
  if (flips && isSymmetric(hooks)) {
    const fs = hooks.map((x, j) => x + ':' + kids[j]).sort().join(',');
    const fb = hooks.map((x, j) => -x + ':' + kids[j]).sort().join(',');
    body = fs < fb ? fs : fb;
  }
  return 'b[' + barKey(hooks) + '](' + body + ')';
}

function itemCanon(kit: Kit, d: Design, it: Item, flips: boolean, depth: number): string | null {
  if (it.t === 'p') return 'p' + kit.pieces[it.i];
  if (depth > kit.bars.length) return null;
  const kids: string[] = [];
  for (const c of d.hooks[it.i]!) {
    if (c === null) return null;
    const k = itemCanon(kit, d, c, flips, depth + 1);
    if (k === null) return null;
    kids.push(k);
  }
  return barCanon(kit.bars[it.i]!, kids, flips);
}

/** Canonical string of a full design, or null if something is empty. `flips: false` keeps mirror images apart. */
export function canon(kit: Kit, d: Design, opts: { flips?: boolean } = {}): string | null {
  if (d.top === null) return null;
  return itemCanon(kit, d, d.top, opts.flips ?? true, 0);
}

// ---- parsing ----

export type Node = { t: 'p'; w: number } | { t: 'b'; hooks: number[]; kids: { pos: number; node: Node }[] };

export function parseCanon(s: string): Node | null {
  let i = 0;
  const int = (): number => {
    const m = /^-?\d+/.exec(s.slice(i));
    if (!m) throw new Error('int');
    i += m[0].length;
    return Number(m[0]);
  };
  const eat = (c: string): void => {
    if (s[i] !== c) throw new Error('expected ' + c);
    i++;
  };
  const node = (): Node => {
    if (s[i] === 'p') {
      i++;
      return { t: 'p', w: int() };
    }
    eat('b');
    eat('[');
    const hooks = [int()];
    while (s[i] === ':') {
      i++;
      hooks.push(int());
    }
    eat(']');
    eat('(');
    const kids: { pos: number; node: Node }[] = [];
    for (;;) {
      const pos = int();
      eat(':');
      kids.push({ pos, node: node() });
      if (s[i] === ',') i++;
      else break;
    }
    eat(')');
    return { t: 'b', hooks, kids };
  };
  try {
    const n = node();
    return i === s.length ? n : null;
  } catch {
    return null;
  }
}

export function nodeWeight(n: Node): number {
  return n.t === 'p' ? n.w : n.kids.reduce((a, k) => a + nodeWeight(k.node), 0);
}

/** Builds a design for `kit` from a canon string (piece and bar ids assigned in kit order). Null if it doesn't fit. */
export function designFromCanon(kit: Kit, s: string): Design | null {
  const root = parseCanon(s);
  if (!root || root.t !== 'b') return null;
  const freeP = new Map<number, number[]>();
  kit.pieces.forEach((w, i) => freeP.set(w, [...(freeP.get(w) ?? []), i]));
  const freeB = new Map<string, number[]>();
  kit.bars.forEach((h, i) => freeB.set(barKey(h), [...(freeB.get(barKey(h)) ?? []), i]));
  const d: Design = { top: null, hooks: kit.bars.map((h) => h.map(() => null)) };
  const build = (n: Node): Item | null => {
    if (n.t === 'p') {
      const i = freeP.get(n.w)?.shift();
      return i === undefined ? null : { t: 'p', i };
    }
    const i = freeB.get(barKey(n.hooks))?.shift();
    if (i === undefined) return null;
    const hooks = kit.bars[i]!;
    for (const k of n.kids) {
      const j = hooks.indexOf(k.pos);
      if (j < 0 || d.hooks[i]![j] !== null) return null;
      const c = build(k.node);
      if (c === null) return null;
      d.hooks[i]![j] = c;
    }
    return { t: 'b', i };
  };
  d.top = build(root);
  if (d.top === null) return null;
  if ([...freeP.values(), ...freeB.values()].some((l) => l.length > 0)) return null;
  if (d.hooks.some((h) => h.some((c) => c === null))) return null;
  return d;
}

// ---- solver ----

interface Sub {
  /** canon -> weight, for every balanced design of this multiset. */
  bal: Map<string, number>;
  /** Number of distinct hangings (balanced or not), mirror images counted apart. */
  all: number;
}

type Group = { P: number[]; B: string[] };

/** Calls `visit` with every unordered partition of `items` into exactly k non-empty groups (live arrays: copy to keep). */
function partitions<T>(items: T[], k: number, visit: (groups: T[][]) => void): void {
  const groups: T[][] = [];
  const rec = (i: number): void => {
    if (items.length - i < k - groups.length) return;
    if (i === items.length) {
      if (groups.length === k) visit(groups);
      return;
    }
    for (const g of groups) {
      g.push(items[i]!);
      rec(i + 1);
      g.pop();
    }
    if (groups.length < k) {
      groups.push([items[i]!]);
      rec(i + 1);
      groups.pop();
    }
  };
  rec(0);
}

const PERMS = new Map<number, number[][]>();
function permutations(n: number): number[][] {
  const hit = PERMS.get(n);
  if (hit) return hit;
  const out: number[][] = [];
  const a = [...Array(n).keys()];
  const rec = (i: number): void => {
    if (i === n) {
      out.push([...a]);
      return;
    }
    for (let j = i; j < n; j++) {
      [a[i], a[j]] = [a[j]!, a[i]!];
      rec(i + 1);
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
  };
  rec(0);
  PERMS.set(n, out);
  return out;
}

const groupSig = (g: Group): string => g.P.join(',') + '|' + g.B.join(',');
const hookCount = (bk: string): number => bk.split(':').length;

/**
 * A memoised solver over multisets (sorted weights, sorted bar keys). Share one across many kits to reuse sub-results.
 * `count: false` lists the ways only (`all` stays 0) and skips groups that can't balance: a fast K for rejecting kits.
 */
export function makeSolver(opts: { count?: boolean } = {}): (P: number[], B: string[]) => Sub {
  const count = opts.count ?? true;
  const memo = new Map<string, Sub>();
  const build = (P: number[], B: string[]): Sub => {
    const key = P.join(',') + '|' + B.join(',');
    const hit = memo.get(key);
    if (hit) return hit;
    const res: Sub = { bal: new Map(), all: 0 };
    memo.set(key, res);
    if (B.length === 0) {
      if (P.length === 1) {
        res.bal.set('p' + P[0], P[0]!);
        res.all = 1;
      }
      return res;
    }
    const W = P.reduce((a, b) => a + b, 0);
    for (const bk of new Set(B)) {
      const hooks = bk.split(':').map(Number);
      const restB = [...B];
      restB.splice(restB.indexOf(bk), 1);
      const items: ({ t: 'p'; v: number } | { t: 'b'; v: string })[] = [
        ...P.map((v) => ({ t: 'p' as const, v })),
        ...restB.map((v) => ({ t: 'b' as const, v })),
      ];
      if (items.length < hooks.length) continue;
      const seenGroups = new Set<string>();
      partitions(items, hooks.length, (parts) => {
        // every item but the root fills one hook, so a hangable group has pieces + bars - 1 hooks
        for (const g of parts) {
          let need = g.length - 1;
          for (const x of g) if (x.t === 'b') need -= hookCount(x.v);
          if (need !== 0) return;
        }
        const gs: Group[] = parts.map((g) => ({
          P: g.flatMap((x) => (x.t === 'p' ? [x.v] : [])).sort((a, b) => a - b),
          B: g.flatMap((x) => (x.t === 'b' ? [x.v] : [])).sort(),
        }));
        const sigs = gs.map(groupSig);
        const sig = [...sigs].sort().join(' / ');
        if (seenGroups.has(sig)) return;
        seenGroups.add(sig);
        const gw = gs.map((g) => g.P.reduce((a, b) => a + b, 0));
        const perms = permutations(gs.length);
        const level = (perm: number[]): boolean => perm.reduce((acc, g, j) => acc + hooks[j]! * gw[g]!, 0) === 0;
        if (!count && !perms.some(level)) return;
        const subs = gs.map((g) => build(g.P, g.B));
        if (subs.some((s) => (count ? s.all === 0 : s.bal.size === 0))) return;
        const seenOrders = new Set<string>();
        for (const perm of perms) {
          // perm[j] = the group on hook j; swapping identical groups gives the same hanging
          const ord = perm.map((g) => sigs[g]).join(' / ');
          if (seenOrders.has(ord)) continue;
          seenOrders.add(ord);
          if (count) res.all += perm.reduce((acc, g) => acc * subs[g]!.all, 1);
          if (!level(perm)) continue;
          const pick = (j: number, kids: string[]): void => {
            if (j === perm.length) {
              res.bal.set(barCanon(hooks, kids, true), W);
              return;
            }
            for (const c of subs[perm[j]!]!.bal.keys()) pick(j + 1, [...kids, c]);
          };
          pick(0, []);
        }
      });
    }
    return res;
  };
  return build;
}

export interface Solution {
  /** Canon strings of every balanced design ("ways"), sorted. */
  ways: string[];
  /** Number of distinct hangings, balanced or not (mirror images counted apart). */
  hangings: number;
}

export function solve(kit: Kit, solver: ReturnType<typeof makeSolver> = makeSolver()): Solution {
  const P = [...kit.pieces].sort((a, b) => a - b);
  const B = kit.bars.map(barKey).sort();
  const r = solver(P, B);
  return { ways: [...r.bal.keys()].sort(), hangings: r.all };
}

/** Canonical kit identity (for duplicate checks): sorted weights and sorted bar keys. */
export function kitKey(kit: Kit): string {
  return [...kit.pieces].sort((a, b) => a - b).join(',') + '|' + kit.bars.map(barKey).sort().join(' ');
}

export interface Difficulty {
  K: number;
  hangings: number;
  /** K / hangings: the chance that a random full hanging balances. */
  share: number;
  /** Some way has a sub-mobile that can swap with a piece of the same weight (the aha). */
  swapAha: boolean;
  /** Distinct top-bar load patterns among the ways (do the ways differ at the top?). */
  topVariety: number;
}

/** Canon of a parsed tree (same string `canon` gives for the design). */
export function nodeCanon(n: Node): string {
  if (n.t === 'p') return 'p' + n.w;
  const kids = n.hooks.map((x) => nodeCanon(n.kids.find((k) => k.pos === x)!.node));
  return barCanon(n.hooks, kids, true);
}

/** Swapping a sub-mobile with a piece of the same weight keeps every bar level; it is an aha only if it gives a new way. */
function hasSwap(root: Node): boolean {
  const base = nodeCanon(root);
  const entries: { e: { pos: number; node: Node }; anc: Set<Node> }[] = [];
  const dfs = (n: Node, anc: Node[]): void => {
    if (n.t !== 'b') return;
    const up = [...anc, n];
    for (const e of n.kids) {
      entries.push({ e, anc: new Set(up) });
      dfs(e.node, up);
    }
  };
  dfs(root, []);
  for (const a of entries) {
    const sub = a.e.node;
    if (sub.t !== 'b') continue;
    const w = nodeWeight(sub);
    for (const b of entries) {
      const piece = b.e.node;
      if (piece.t !== 'p' || piece.w !== w || b.anc.has(sub)) continue;
      a.e.node = piece;
      b.e.node = sub;
      const c = nodeCanon(root);
      a.e.node = sub;
      b.e.node = piece;
      if (c !== base) return true;
    }
  }
  return false;
}

function topPattern(root: Node): string {
  if (root.t !== 'b') return '';
  const loads = root.kids.map((k) => k.pos + ':' + nodeWeight(k.node));
  if (!isSymmetric(root.hooks)) return loads.join(',');
  const a = [...loads].sort().join(',');
  const b = root.kids.map((k) => -k.pos + ':' + nodeWeight(k.node)).sort().join(',');
  return a < b ? a : b;
}

export function difficulty(sol: Solution): Difficulty {
  const roots = sol.ways.map(parseCanon).filter((n): n is Node => n !== null);
  return {
    K: sol.ways.length,
    hangings: sol.hangings,
    share: sol.hangings ? sol.ways.length / sol.hangings : 0,
    swapAha: roots.some(hasSwap),
    topVariety: new Set(roots.map(topPattern)).size,
  };
}
