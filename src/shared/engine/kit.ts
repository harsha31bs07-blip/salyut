// Kit, design and the balance rules. Pure and deterministic: shared by client, server and the pack CLI.

/** A daily kit. Piece id = index in `pieces`; bar id = index in `bars`. */
export interface Kit {
  /** Piece weights, integers 1-6. */
  pieces: number[];
  /** Hook positions per bar: ascending integers in -4..4, no 0, at least one on each side. */
  bars: number[][];
}

export type Item = { t: 'p'; i: number } | { t: 'b'; i: number };

/** Where things hang. `top` is the ceiling hook; `hooks[bar][hook]` is what hangs on that hook. */
export interface Design {
  top: Item | null;
  hooks: (Item | null)[][];
}

export interface BarState {
  /** sum(position x load) over the bar's hooks; empty hooks count as 0. */
  torque: number;
  /** Total weight hanging from this bar. */
  load: number;
  full: boolean;
  level: boolean;
}

export const MIN_WEIGHT = 1;
export const MAX_WEIGHT = 6;
export const MAX_POS = 4;

export const barKey = (hooks: readonly number[]): string => hooks.join(':');
export const isSymmetric = (hooks: readonly number[]): boolean => hooks.every((x) => hooks.includes(-x));
export const itemKey = (it: Item): string => it.t + it.i;
export const sameItem = (a: Item | null, b: Item | null): boolean =>
  a === b || (a !== null && b !== null && a.t === b.t && a.i === b.i);

export function emptyDesign(kit: Kit): Design {
  return { top: null, hooks: kit.bars.map((h) => h.map(() => null)) };
}

export function cloneDesign(d: Design): Design {
  return { top: d.top, hooks: d.hooks.map((h) => [...h]) };
}

/** Validates a kit (also used for player-made kits). Returns an error code or null. */
export function checkKit(kit: Kit): string | null {
  if (!kit || !Array.isArray(kit.pieces) || !Array.isArray(kit.bars)) return 'shape';
  const n = kit.pieces.length;
  const b = kit.bars.length;
  if (n < 2 || n > 8 || b < 1 || b > 4) return 'size';
  if (!kit.pieces.every((w) => Number.isInteger(w) && w >= MIN_WEIGHT && w <= MAX_WEIGHT)) return 'weight';
  let hooks = 0;
  for (const h of kit.bars) {
    if (!Array.isArray(h) || h.length < 2 || h.length > 3) return 'hooks';
    if (!h.every((x) => Number.isInteger(x) && x !== 0 && Math.abs(x) <= MAX_POS)) return 'position';
    for (let j = 1; j < h.length; j++) if (h[j]! <= h[j - 1]!) return 'order';
    if (h[0]! > 0 || h[h.length - 1]! < 0) return 'side';
    hooks += h.length;
  }
  if (hooks !== n + b - 1) return 'count';
  return null;
}

function inKit(kit: Kit, it: unknown): it is Item {
  if (!it || typeof it !== 'object') return false;
  const { t, i } = it as { t?: unknown; i?: unknown };
  if (!Number.isInteger(i) || (i as number) < 0) return false;
  if (t === 'p') return (i as number) < kit.pieces.length;
  if (t === 'b') return (i as number) < kit.bars.length;
  return false;
}

/** parent[bar] = the bar it hangs from, -1 for the ceiling, undefined if it is not hung. */
function parents(d: Design): Map<string, number> {
  const m = new Map<string, number>();
  if (d.top) m.set(itemKey(d.top), -1);
  d.hooks.forEach((h, b) => h.forEach((it) => it && m.set(itemKey(it), b)));
  return m;
}

/** Shape check for any design (also untrusted input on the server). Returns an error code or null. */
export function checkDesign(kit: Kit, d: Design): string | null {
  if (!d || typeof d !== 'object' || !Array.isArray(d.hooks) || d.hooks.length !== kit.bars.length) return 'shape';
  for (let b = 0; b < kit.bars.length; b++) {
    const h = d.hooks[b];
    if (!Array.isArray(h) || h.length !== kit.bars[b]!.length) return 'shape';
  }
  const seen = new Set<string>();
  for (const it of [d.top, ...d.hooks.flat()]) {
    if (it === null) continue;
    if (!inKit(kit, it)) return 'item';
    const k = itemKey(it);
    if (seen.has(k)) return 'reused';
    seen.add(k);
  }
  const par = parents(d);
  for (let b = 0; b < kit.bars.length; b++) {
    let cur = par.get('b' + b);
    for (let steps = 0; cur !== undefined && cur !== -1; steps++) {
      if (cur === b || steps > kit.bars.length) return 'cycle';
      cur = par.get('b' + cur);
    }
  }
  return null;
}

/** Weight of an item: a piece's own weight, or everything hanging below a bar. Needs a design without cycles. */
export function weightOf(kit: Kit, d: Design, it: Item | null): number {
  if (it === null) return 0;
  if (it.t === 'p') return kit.pieces[it.i]!;
  let w = 0;
  for (const c of d.hooks[it.i]!) w += weightOf(kit, d, c);
  return w;
}

export function torque(kit: Kit, d: Design, bar: number): number {
  const h = kit.bars[bar]!;
  let t = 0;
  d.hooks[bar]!.forEach((c, j) => (t += h[j]! * weightOf(kit, d, c)));
  return t;
}

/** Per-bar state for every bar, hung or not. Logic is integer torque only. */
export function levelState(kit: Kit, d: Design): BarState[] {
  return kit.bars.map((_, b) => {
    const t = torque(kit, d, b);
    const full = d.hooks[b]!.every((c) => c !== null);
    return { torque: t, load: weightOf(kit, d, { t: 'b', i: b }), full, level: full && t === 0 };
  });
}

/** Every item used once, every hook filled, every bar level. Total hooks = pieces + bars - 1 makes this a tree. */
export function isSolved(kit: Kit, d: Design): boolean {
  if (checkDesign(kit, d) !== null || d.top === null || d.top.t !== 'b') return false;
  if (!d.hooks.every((h) => h.every((c) => c !== null))) return false;
  return kit.bars.every((_, b) => torque(kit, d, b) === 0);
}

/** Items not hanging anywhere (the tray). Bars in the tray may still hold their own sub-mobile. */
export function trayItems(kit: Kit, d: Design): Item[] {
  const used = new Set([d.top, ...d.hooks.flat()].filter((x): x is Item => x !== null).map(itemKey));
  const out: Item[] = [];
  kit.pieces.forEach((_, i) => used.has('p' + i) || out.push({ t: 'p', i }));
  kit.bars.forEach((_, i) => used.has('b' + i) || out.push({ t: 'b', i }));
  return out;
}

export type Slot = { bar: number; hook: number } | 'top';

/** Where an item hangs, or null if it is in the tray. */
export function slotOf(d: Design, it: Item): Slot | null {
  if (sameItem(d.top, it)) return 'top';
  for (let b = 0; b < d.hooks.length; b++) {
    const j = d.hooks[b]!.findIndex((c) => sameItem(c, it));
    if (j >= 0) return { bar: b, hook: j };
  }
  return null;
}

/** Returns a new design with `it` (and its sub-mobile) moved to `slot`; whatever was there goes to the tray. */
export function place(kit: Kit, d: Design, it: Item, slot: Slot): Design {
  const n = remove(d, it);
  if (slot === 'top') n.top = it;
  else n.hooks[slot.bar]![slot.hook] = it;
  if (checkDesign(kit, n) !== null) return d; // e.g. hanging a bar inside its own sub-mobile
  return n;
}

/** Returns a new design with `it` taken off its hook (its sub-mobile stays attached to it). */
export function remove(d: Design, it: Item): Design {
  const n = cloneDesign(d);
  if (sameItem(n.top, it)) n.top = null;
  for (const h of n.hooks) for (let j = 0; j < h.length; j++) if (sameItem(h[j]!, it)) h[j] = null;
  return n;
}
