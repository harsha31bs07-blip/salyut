import { describe, expect, it } from 'vitest';
import {
  BANDS,
  addDays,
  buildDays,
  checkPack,
  HOOK_SETS,
  bandFor,
  canon,
  checkDesign,
  checkKit,
  designFromCanon,
  difficulty,
  emptyDesign,
  generate,
  hint,
  isSolved,
  isSymmetric,
  levelState,
  makeSolver,
  nodeWeight,
  parseCanon,
  passes,
  place,
  remove,
  rng,
  solve,
  type Design,
  type Hint,
  type Item,
  type Kit,
  type PackDay,
  type Slot,
} from './index';

// ---- brute-force oracle: try every bijection of items onto slots (ceiling + every hook) ----

function* perms(n: number): Generator<number[]> {
  const a = [...Array(n).keys()];
  function* rec(i: number): Generator<number[]> {
    if (i === n) yield [...a];
    for (let j = i; j < n; j++) {
      [a[i], a[j]] = [a[j]!, a[i]!];
      yield* rec(i + 1);
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
  }
  yield* rec(0);
}

function slots(kit: Kit): Slot[] {
  return ['top', ...kit.bars.flatMap((h, bar) => h.map((_, hook) => ({ bar, hook })))];
}

function items(kit: Kit): Item[] {
  return [...kit.pieces.map((_, i) => ({ t: 'p' as const, i })), ...kit.bars.map((_, i) => ({ t: 'b' as const, i }))];
}

function* allFullDesigns(kit: Kit): Generator<Design> {
  const S = slots(kit);
  const I = items(kit);
  for (const p of perms(I.length)) {
    const d = emptyDesign(kit);
    S.forEach((s, k) => {
      if (s === 'top') d.top = I[p[k]!]!;
      else d.hooks[s.bar]![s.hook] = I[p[k]!]!;
    });
    if (d.top?.t === 'b' && checkDesign(kit, d) === null) yield d;
  }
}

function oracle(kit: Kit): { ways: string[]; hangings: number } {
  const ways = new Set<string>();
  const raw = new Set<string>();
  for (const d of allFullDesigns(kit)) {
    raw.add(canon(kit, d, { flips: false })!);
    if (isSolved(kit, d)) ways.add(canon(kit, d)!);
  }
  return { ways: [...ways].sort(), hangings: raw.size };
}

function randomSmallKit(r: () => number): Kit {
  for (;;) {
    const n = 2 + Math.floor(r() * 4); // 2-5 pieces
    const b = 1 + Math.floor(r() * 3); // 1-3 bars
    const total = n + b - 1;
    if (n + b > 7 || total < 2 * b || total > 3 * b) continue;
    const counts = Array(b).fill(2) as number[];
    for (let extra = total - 2 * b; extra > 0; ) {
      const j = Math.floor(r() * b);
      if (counts[j]! < 3) {
        counts[j]!++;
        extra--;
      }
    }
    const pieces = Array.from({ length: n }, () => 1 + Math.floor(r() * 4)).sort((x, y) => x - y);
    const bars = counts.map((c) => [...HOOK_SETS[c]![Math.floor(r() * HOOK_SETS[c]!.length)]!]);
    return { pieces, bars };
  }
}

const apply = (kit: Kit, d: Design, h: Hint): Design =>
  h.kind === 'place' ? place(kit, d, h.item, h.slot) : h.kind === 'remove' ? remove(d, h.item) : d;

const EXAMPLE: Kit = { pieces: [1, 2, 2, 3, 4, 4], bars: [[-1, 3], [-2, 1, 3], [-3, 2, 4]] };

// ---- tests ----

describe('rules', () => {
  const kit: Kit = { pieces: [2, 1], bars: [[-1, 2]] };
  it('torque and level', () => {
    const d: Design = { top: { t: 'b', i: 0 }, hooks: [[{ t: 'p', i: 0 }, { t: 'p', i: 1 }]] };
    expect(levelState(kit, d)[0]).toEqual({ torque: 0, load: 3, full: true, level: true });
    expect(isSolved(kit, d)).toBe(true);
    const s: Design = { top: { t: 'b', i: 0 }, hooks: [[{ t: 'p', i: 1 }, { t: 'p', i: 0 }]] };
    expect(levelState(kit, s)[0]!.torque).toBe(3);
    expect(isSolved(kit, s)).toBe(false);
  });
  it('empty hooks count as 0', () => {
    const d: Design = { top: { t: 'b', i: 0 }, hooks: [[{ t: 'p', i: 0 }, null]] };
    expect(levelState(kit, d)[0]).toEqual({ torque: -2, load: 2, full: false, level: false });
  });
  it('checkDesign rejects reuse, cycles and bad shapes', () => {
    const k: Kit = { pieces: [1, 1, 1], bars: [[-1, 1], [-1, 1]] };
    expect(checkDesign(k, { top: { t: 'p', i: 0 }, hooks: [[{ t: 'p', i: 0 }, null], [null, null]] })).toBe('reused');
    expect(checkDesign(k, { top: null, hooks: [[{ t: 'b', i: 1 }, null], [{ t: 'b', i: 0 }, null]] })).toBe('cycle');
    expect(checkDesign(k, { top: null, hooks: [[null, null]] })).toBe('shape');
    expect(checkDesign(k, { top: { t: 'p', i: 9 }, hooks: [[null, null], [null, null]] })).toBe('item');
    expect(checkDesign(k, emptyDesign(k))).toBeNull();
  });
  it('place refuses to hang a bar inside its own sub-mobile', () => {
    const k: Kit = { pieces: [1, 1, 1], bars: [[-1, 1], [-1, 1]] };
    const d = place(k, emptyDesign(k), { t: 'b', i: 1 }, { bar: 0, hook: 0 });
    expect(place(k, d, { t: 'b', i: 0 }, { bar: 1, hook: 0 })).toBe(d);
  });
  it('checkKit', () => {
    expect(checkKit(EXAMPLE)).toBeNull();
    expect(checkKit({ pieces: [1, 2, 3], bars: [[-1, 2]] })).toBe('count');
    expect(checkKit({ pieces: [1, 2], bars: [[0, 2]] })).toBe('position');
    expect(checkKit({ pieces: [1, 2], bars: [[1, 2]] })).toBe('side');
    expect(checkKit({ pieces: [1, 7], bars: [[-1, 2]] })).toBe('weight');
    expect(checkKit({ pieces: [1, 2], bars: [[2, -1]] })).toBe('order');
  });
});

describe('solver', () => {
  it('matches the brute-force oracle on 200 random small kits', () => {
    const r = rng(20261125);
    const solver = makeSolver();
    const quick = makeSolver({ count: false });
    let withWays = 0;
    for (let t = 0; t < 200; t++) {
      const kit = randomSmallKit(r);
      const want = oracle(kit);
      const got = solve(kit, solver);
      expect(got, JSON.stringify(kit)).toEqual(want);
      expect(solve(kit, quick).ways, 'quick ' + JSON.stringify(kit)).toEqual(want.ways);
      if (got.ways.length > 0) withWays++;
    }
    expect(withWays).toBeGreaterThan(20); // the comparison must cover real solutions, not only empty sets
  });

  it('finds the 6 ways of the probe example out of 10,080 hangings', () => {
    const s = solve(EXAMPLE);
    expect(s.ways.length).toBe(6);
    expect(s.hangings).toBe(10080);
  });

  it('every way round-trips through designFromCanon and is solved', () => {
    const r = rng(7);
    const kits = [EXAMPLE, ...Array.from({ length: 60 }, () => randomSmallKit(r))];
    for (const kit of kits)
      for (const w of solve(kit).ways) {
        const d = designFromCanon(kit, w);
        expect(d, w).not.toBeNull();
        expect(isSolved(kit, d!)).toBe(true);
        expect(canon(kit, d!)).toBe(w);
        expect(parseCanon(w) && nodeWeight(parseCanon(w)!)).toBe(kit.pieces.reduce((a, b) => a + b, 0));
      }
  });

  it('canon ignores equal-piece swaps, identical-bar swaps and mirror flips', () => {
    // canon does not need balance: top [-2,2] holds two identical [-1,1] bars, one with the 1s, one with the 2s
    const kit: Kit = { pieces: [1, 1, 2, 2], bars: [[-2, 2], [-1, 1], [-1, 1]] };
    const d: Design = {
      top: { t: 'b', i: 0 },
      hooks: [
        [{ t: 'b', i: 1 }, { t: 'b', i: 2 }],
        [{ t: 'p', i: 0 }, { t: 'p', i: 1 }],
        [{ t: 'p', i: 2 }, { t: 'p', i: 3 }],
      ],
    };
    expect(levelState(kit, d).map((s) => s.torque)).toEqual([4, 0, 0]);
    const base = canon(kit, d);
    const swappedPieces: Design = { ...d, hooks: [d.hooks[0]!, [{ t: 'p', i: 1 }, { t: 'p', i: 0 }], d.hooks[2]!] };
    const swappedBars: Design = {
      top: d.top,
      hooks: [[{ t: 'b', i: 2 }, { t: 'b', i: 1 }], d.hooks[2]!, d.hooks[1]!],
    };
    const mirrored: Design = { ...d, hooks: [[{ t: 'b', i: 2 }, { t: 'b', i: 1 }], d.hooks[1]!, d.hooks[2]!] };
    expect(canon(kit, swappedPieces)).toBe(base);
    expect(canon(kit, swappedBars)).toBe(base); // identical bars relabelled
    expect(canon(kit, mirrored)).toBe(base); // [-2,2] is symmetric
    expect(canon(kit, mirrored, { flips: false })).not.toBe(canon(kit, d, { flips: false }));
    expect(isSymmetric([-2, 2])).toBe(true);
    expect(isSymmetric([-2, 1, 2])).toBe(false);
  });

  it('difficulty reports K, share and the swap aha', () => {
    // top [-3,1,2] with 2 | sub-mobile(1,1) | 2: the weight-2 sub-mobile swaps with the 2 at -3 -> a new way
    const swap = difficulty(solve({ pieces: [1, 1, 2, 2], bars: [[-3, 1, 2], [-1, 1]] }));
    expect(swap.K).toBeGreaterThanOrEqual(2);
    expect(swap.swapAha).toBe(true);
    // only way: 3 | sub-mobile(1 at -2, 2 at +1) on [-1,1]; swapping them is just the mirror, so no aha
    const mirror = difficulty(solve({ pieces: [1, 2, 3], bars: [[-1, 1], [-2, 1]] }));
    expect(mirror.K).toBe(1);
    expect(mirror.swapAha).toBe(false);
    const ex = difficulty(solve(EXAMPLE));
    expect(ex.K).toBe(6);
    expect(ex.share).toBeCloseTo(6 / 10080);
  });
});

describe('generator', () => {
  it('is deterministic per seed', () => {
    const a = generate(123, BANDS[1]!, { candidates: 2 });
    const b = generate(123, BANDS[1]!, { candidates: 2 });
    expect(a).not.toBeNull();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(generate(124, BANDS[1]!, { candidates: 2 })?.kit)).not.toBe(JSON.stringify(a!.kit));
  });

  it('meets the Mon-Wed bands', () => {
    const solver = makeSolver();
    for (const band of [BANDS[1]!, BANDS[2]!, BANDS[3]!])
      for (const seed of [1, 2]) {
        const g = generate(seed, band, { candidates: 2, solver });
        expect(g, band.name).not.toBeNull();
        expect(checkKit(g!.kit)).toBeNull();
        expect(passes(g!.kit, g!.diff, band)).toBe(true);
        expect(g!.kit.pieces.length).toBe(band.pieces);
      }
  });

  it('maps dates to weekday bands (UTC)', () => {
    expect(bandFor('2026-11-30').name).toBe('Mon');
    expect(bandFor('2026-12-06').name).toBe('Sun');
  });
});

describe('hints', () => {
  const solver = makeSolver();
  const kits = [EXAMPLE, ...[1, 2, 3].map((s) => generate(s, BANDS[3]!, { candidates: 1, solver })!.kit)];

  it('level 2 hints solve the kit from empty', () => {
    for (const kit of kits) {
      const ways = solve(kit, solver).ways;
      let d = emptyDesign(kit);
      for (let step = 0; step < 40 && !isSolved(kit, d); step++) {
        const h = hint(kit, d, ways, 2);
        expect(h).not.toBeNull();
        d = apply(kit, d, h!);
      }
      expect(isSolved(kit, d)).toBe(true);
      expect(hint(kit, d, ways, 2, [])).toBeNull();
    }
  });

  it('level 2 hints recover from a scrambled full design', () => {
    const r = rng(99);
    for (const kit of kits) {
      const ways = solve(kit, solver).ways;
      const all = [...allFullDesignsSample(kit, r, 3)];
      for (let d of all) {
        for (let step = 0; step < 60 && !isSolved(kit, d); step++) d = apply(kit, d, hint(kit, d, ways, 2)!);
        expect(isSolved(kit, d)).toBe(true);
      }
    }
  });

  it('prefers ways not found yet', () => {
    const ways = solve(EXAMPLE, solver).ways;
    let d = emptyDesign(EXAMPLE);
    for (let step = 0; step < 40 && !isSolved(EXAMPLE, d); step++) d = apply(EXAMPLE, d, hint(EXAMPLE, d, ways, 2, ways.slice(0, 5))!);
    expect(canon(EXAMPLE, d)).toBe(ways[5]);
  });

  it('level 1 names a real top-bar load', () => {
    for (const kit of kits) {
      const ways = solve(kit, solver).ways;
      const h = hint(kit, emptyDesign(kit), ways, 1);
      expect(h?.kind).toBe('load');
      if (h?.kind !== 'load') continue;
      const pos = kit.bars[h.bar]![h.hook]!;
      const ok = ways.some((w) => {
        const n = parseCanon(w)!;
        return (
          n.t === 'b' &&
          n.hooks.join(':') === kit.bars[h.bar]!.join(':') &&
          n.kids.some((k) => (k.pos === pos || (isSymmetric(n.hooks) && k.pos === -pos)) && nodeWeight(k.node) === h.load)
        );
      });
      expect(ok).toBe(true);
    }
  });
});

/** A few random full designs (not necessarily balanced), via random bijections. */
function* allFullDesignsSample(kit: Kit, r: () => number, n: number): Generator<Design> {
  const S = slots(kit);
  let made = 0;
  for (let t = 0; t < 1000 && made < n; t++) {
    const I = items(kit);
    for (let i = I.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [I[i], I[j]] = [I[j]!, I[i]!];
    }
    const d = emptyDesign(kit);
    S.forEach((s, k) => {
      if (s === 'top') d.top = I[k]!;
      else d.hooks[s.bar]![s.hook] = I[k]!;
    });
    if (d.top?.t === 'b' && checkDesign(kit, d) === null) {
      made++;
      yield d;
    }
  }
}

describe('pack', () => {
  const days = buildDays([], '2026-11-30', '2026-12-02', { candidates: 2 }); // Mon-Wed: fast bands

  it('builds contiguous days that pass the checker', () => {
    expect(days.map((d) => d.date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
    expect(checkPack({ bandsFrom: '2026-11-30', days }, { solveEvery: 1 })).toEqual([]);
  });

  it('catches a gap, a repeated kit, a bad way and a missed band', () => {
    const [mon, tue, wed] = days as [PackDay, PackDay, PackDay];
    const gap = { ...wed, date: addDays(wed.date, 1) };
    expect(checkPack({ bandsFrom: mon.date, days: [mon, tue, gap] }).join()).toContain('does not follow');
    const dup = { ...tue, kit: mon.kit, ways: mon.ways, hangings: mon.hangings };
    expect(checkPack({ bandsFrom: '2027-01-01', days: [mon, dup] }).join()).toContain('repeats the kit');
    const bad = { ...mon, ways: [...mon.ways.slice(1), mon.ways[0]!.replace(/p(\d)/, (_, w) => 'p' + (7 - Number(w)))].sort() };
    expect(checkPack({ bandsFrom: mon.date, days: [bad] }).join()).toMatch(/does not balance|not sorted|misses/);
    const hard = { ...mon, ways: mon.ways.slice(0, 1) };
    expect(checkPack({ bandsFrom: mon.date, days: [hard] }).join()).toContain('misses the Mon band');
    expect(checkPack({ bandsFrom: mon.date, days: [hard] }, { solveEvery: 1 }).join()).toContain('differ from the solver');
  });
});
