import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDays, checkPack, type Pack } from '../shared/engine';

const file = new URL('./pack.json', import.meta.url);
const pack = JSON.parse(readFileSync(file, 'utf8')) as Pack;

describe('daily pack', () => {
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
