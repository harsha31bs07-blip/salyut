// Hints. Level 1 names the load one hook of the top bar must carry; level 2 hangs (or moves, or takes off) one item.
// The target is the way that agrees most with what the player has hung, preferring ways they haven't found yet.

import {
  barKey,
  isSymmetric,
  itemKey,
  trayItems,
  weightOf,
  type Design,
  type Item,
  type Kit,
  type Slot,
} from './kit';
import { nodeWeight, parseCanon, type Node } from './solve';

export type Hint =
  | { kind: 'load'; bar: number; hook: number; load: number }
  | { kind: 'place'; item: Item; slot: Slot }
  | { kind: 'remove'; item: Item };

type Issue = { type: 'empty'; slot: Slot; need: Node; depth: number } | { type: 'wrong'; item: Item; depth: number };

interface Walk {
  score: number;
  issues: Issue[];
  /** Items already where the target wants them. */
  ok: string[];
}

function fits(kit: Kit, it: Item, n: Node): boolean {
  if (n.t === 'p') return it.t === 'p' && kit.pieces[it.i] === n.w;
  return it.t === 'b' && barKey(kit.bars[it.i]!) === barKey(n.hooks);
}

function walk(kit: Kit, d: Design, n: Node, cur: Item | null, slot: Slot, depth: number): Walk {
  if (cur === null) return { score: 0, issues: [{ type: 'empty', slot, need: n, depth }], ok: [] };
  if (!fits(kit, cur, n)) return { score: 0, issues: [{ type: 'wrong', item: cur, depth }], ok: [] };
  if (n.t === 'p' || cur.t === 'p') return { score: 1, issues: [], ok: [itemKey(cur)] };
  const bar = cur.i;
  const hooks = kit.bars[bar]!;
  const orient = (flip: boolean): Walk => {
    const out: Walk = { score: 1, issues: [], ok: [itemKey(cur)] };
    const kids = n.kids
      .map((k) => ({ j: hooks.indexOf(flip ? -k.pos : k.pos), node: k.node }))
      .sort((a, b) => a.j - b.j);
    for (const k of kids) {
      const r = walk(kit, d, k.node, d.hooks[bar]![k.j] ?? null, { bar, hook: k.j }, depth + 1);
      out.score += r.score;
      out.issues.push(...r.issues);
      out.ok.push(...r.ok);
    }
    return out;
  };
  const a = orient(false);
  if (!isSymmetric(hooks)) return a;
  const b = orient(true);
  return b.score > a.score ? b : a;
}

function allItems(kit: Kit): Item[] {
  return [
    ...kit.pieces.map((_, i) => ({ t: 'p' as const, i })),
    ...kit.bars.map((_, i) => ({ t: 'b' as const, i })),
  ];
}

function loadHint(kit: Kit, d: Design, root: Node): Hint | null {
  if (root.t !== 'b') return null;
  const key = barKey(root.hooks);
  let bar: number;
  if (d.top?.t === 'b' && barKey(kit.bars[d.top.i]!) === key) bar = d.top.i;
  else {
    const tray = trayItems(kit, d).filter((it) => it.t === 'b' && barKey(kit.bars[it.i]!) === key);
    const any = kit.bars.findIndex((h) => barKey(h) === key);
    bar = tray[0]?.i ?? any;
    if (bar < 0) return null;
  }
  const hooks = kit.bars[bar]!;
  const now = hooks.map((_, j) => weightOf(kit, d, d.hooks[bar]![j] ?? null));
  const want = (flip: boolean): number[] =>
    hooks.map((x) => nodeWeight(root.kids.find((k) => (flip ? -k.pos : k.pos) === x)!.node));
  let target = want(false);
  if (isSymmetric(hooks)) {
    const alt = want(true);
    const agree = (t: number[]): number => t.filter((w, j) => w === now[j]).length;
    if (agree(alt) > agree(target)) target = alt;
  }
  let hook = target.findIndex((w, j) => w !== now[j]);
  if (hook < 0) hook = target.indexOf(Math.max(...target));
  return { kind: 'load', bar, hook, load: target[hook]! };
}

/**
 * @param ways every way of the kit (canon strings, from the pack)
 * @param found ways this player already found
 * @returns null when the design is already one of the ways
 */
export function hint(kit: Kit, d: Design, ways: readonly string[], level: 1 | 2, found: readonly string[] = []): Hint | null {
  const fresh = ways.filter((w) => !found.includes(w));
  let best: { root: Node; r: Walk } | null = null;
  for (const w of fresh.length ? fresh : ways) {
    const root = parseCanon(w);
    if (!root) continue;
    const r = walk(kit, d, root, d.top, 'top', 0);
    if (!best || r.score > best.r.score) best = { root, r };
  }
  if (!best) return null;
  if (level === 1) return loadHint(kit, d, best.root);

  const issues = [...best.r.issues].sort((a, b) => a.depth - b.depth);
  const ok = new Set(best.r.ok);
  const tray = new Set(trayItems(kit, d).map(itemKey));
  for (const is of issues) {
    if (is.type !== 'empty') continue;
    const cands = allItems(kit)
      .filter((it) => fits(kit, it, is.need) && !ok.has(itemKey(it)))
      .sort((a, b) => Number(tray.has(itemKey(b))) - Number(tray.has(itemKey(a))));
    if (cands[0]) return { kind: 'place', item: cands[0], slot: is.slot };
  }
  const wrong = issues.find((i) => i.type === 'wrong');
  return wrong && wrong.type === 'wrong' ? { kind: 'remove', item: wrong.item } : null;
}
