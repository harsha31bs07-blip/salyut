import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it, test } from 'vitest';
import { addDays, checkPack, type Pack } from '../shared/engine';
import { bandForDate, checkBoard, edges, meets, run, solve, type Board } from '../shared/fuse';
import fusePack from './fusepack.json';

const file = new URL('./pack.json', import.meta.url);
const pack = JSON.parse(readFileSync(file, 'utf8')) as Pack;

describe('legacy pack used by npm run pack', () => {
  it('runs without gaps through Mar 31 2027', () => {
    const first = pack.days[0]!.date;
    expect(first <= '2026-11-26').toBe(true);
    expect(pack.days.at(-1)!.date).toBe('2027-03-31');
    expect(pack.days.length).toBe(1 + Math.round((Date.parse('2027-03-31') - Date.parse(first)) / 86_400_000));
    expect(addDays(first, pack.days.length - 1)).toBe('2027-03-31');
  });

  it('meets the band targets, never repeats a kit within 90 days, and every way balances', () => {
    // every 10th day is also re-solved from scratch, so a missing way would show
    expect(checkPack(pack, { solveEvery: 10 })).toEqual([]);
  });

  it('stays small enough to bundle into the server', () => {
    expect(statSync(file).size).toBeLessThan(150_000);
  });
});

describe('Fuse daily pack', () => {
  it('has a valid board for every date through Mar 31 2027', () => {
    const first = fusePack.days[0]!.date;
    expect(fusePack.days.at(-1)!.date).toBe('2027-03-31');
    for (const [i, { date, board }] of fusePack.days.entries()) {
      expect(date).toBe(addDays(first, i));
      expect(checkBoard(board as Board), date).toBeNull();
    }
  });

  it('breaks the growth order and keeps sweeps out of the first sparks slots', () => {
    for (const day of fusePack.days) {
      const board = day.board as Board;
      const e = edges(board);
      const sol = solve(board, e);
      expect(day.sweeps, day.date).toEqual(sol.sweeps);
      expect(sol.sweeps, day.date).not.toHaveLength(0);
      expect(sol.sweeps.every((starts) => starts.some((i) => i >= board.sparks)), day.date).toBe(true);
      const inGrowthOrder = board.pieces.every((_, i) => i < board.sparks || e.slice(0, i).some((hits) => hits.includes(i)));
      expect(inGrowthOrder, day.date).toBe(false);
    }
  });

  it('keeps the published days and meets the current bands from Dec 5 2026', () => {
    expect(fusePack.days.slice(0, 5).map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    // Digests of the published entries: #1-#4 as shipped in 08313c4, #1-#5 as shipped in 685f923 (live Dec 5).
    expect(createHash('sha256').update(JSON.stringify(fusePack.days.slice(0, 4))).digest('hex')).toBe(
      'c09bbade00155c14bdd1bb940a26b3c2eed9b5eeea83c5f506f7855f3f2f22ae',
    );
    expect(createHash('sha256').update(JSON.stringify(fusePack.days.slice(0, 5))).digest('hex')).toBe(
      '801ab40171d0a811fce3c3a42b03287735934ecfa8460051bb2d6b71e9213a00',
    );
    for (const day of fusePack.days.filter((d) => d.date >= '2026-12-05')) {
      const board = day.board as Board;
      const e = edges(board);
      expect(meets(board, bandForDate(day.date), solve(board, e), e), day.date).toBe(true);
    }
  });

  it('stays small enough to bundle into the server', () => {
    expect(statSync(new URL('./fusepack.json', import.meta.url)).size).toBeLessThan(150_000);
  });
});

test('one spark: a failed match never lights a winning piece (the faded "ruled out" hint is always safe)', () => {
  for (const d of fusePack.days) {
    const b = d.board as Board;
    if (b.sparks !== 1) continue;
    const winners = new Set(d.sweeps.flat());
    for (let i = 0; i < b.pieces.length; i++) {
      const r = run(b, [i]);
      if (r.count === b.pieces.length) continue;
      for (const lit of r.waves.flat()) expect(winners.has(lit), `${d.date} start ${i} lit winner ${lit}`).toBe(false);
    }
  }
});
