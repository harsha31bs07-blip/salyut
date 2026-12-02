import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDays, checkPack, type Pack } from '../shared/engine';
import { checkBoard, edges, solve, type Board } from '../shared/fuse';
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

  it('stays small enough to bundle into the server', () => {
    expect(statSync(new URL('./fusepack.json', import.meta.url)).size).toBeLessThan(150_000);
  });
});
