import { expect } from 'vitest';
import { redis } from '@devvit/web/server';
import { test } from '../test';
import pack from '../fusepack.json';
import { run, type Board } from '../../shared/fuse/board';
import { addDays } from '../../shared/engine/pack';
import { bumpStreak, dailyGet, dayFor, dayStats, playMatch, PlayError, postDate, today, type Day } from './fuse';
import { createDailyPost, postTitle } from './post';

const one = dayFor('2026-12-01')!; // sparks 1
const two = dayFor(pack.days.find((d) => d.board.sparks === 2)!.date)!;
const sweep = (d: Day) => pack.days.find((p) => p.date === d.date)!.sweeps[0]!;
/** A single start that does not clear the board. */
const miss = (d: Day) => {
  const b = d.board as Board;
  const i = b.pieces.findIndex((_, j) => run(b, [j]).count < b.pieces.length);
  return [i];
};
const user = (n: number) => ({ userId: `t2_u${n}`, username: `u${n}` });

test('daily.get sends the board but never the sweeps', async () => {
  const d = await dailyGet(one, user(1));
  const json = JSON.stringify(d);
  expect(json).not.toContain('sweeps');
  expect(json).not.toContain('"best"');
  expect(d).toMatchObject({ date: '2026-12-01', number: 1, matches: [], sweptOn: null, streak: null });
  expect(Number(await redis.get('plays:2026-12-01'))).toBe(1);
});

test('a sweep on match 1 ends the day, records hist, taps, first sweeper and streak', async () => {
  const r = await playMatch(one, user(1), 1, sweep(one));
  expect(r).toMatchObject({ swept: true, sweptOn: 1, firstSweeper: true, streak: { cur: 1, best: 1 } });
  const s = await dayStats(one);
  expect(s.hist).toEqual([0, 1, 0, 0]);
  expect(s.players).toBe(1);
  expect(s.firstSweeper).toBe('u1');
  expect(s.taps[sweep(one)[0]!]).toBe(1);
  const again = await dailyGet(one, user(1));
  expect(again.sweptOn).toBe(1);
  expect(again.matches).toHaveLength(1);
  // no more matches after a sweep
  await expect(playMatch(one, user(1), 2, miss(one))).rejects.toBeInstanceOf(PlayError);
});

test('three misses end the day with no sweep; only match 1 counts for taps', async () => {
  const m = miss(one);
  expect((await playMatch(one, user(1), 1, m)).sweptOn).toBeNull();
  expect((await playMatch(one, user(1), 2, m)).sweptOn).toBeNull();
  const r = await playMatch(one, user(1), 3, m);
  expect(r).toMatchObject({ swept: false, sweptOn: 0, firstSweeper: false });
  const s = await dayStats(one);
  expect(s.hist).toEqual([1, 0, 0, 0]);
  expect(s.taps[m[0]!]).toBe(1);
});

test('replaying a recorded match changes nothing; skipping a match is refused', async () => {
  await playMatch(one, user(1), 1, miss(one));
  const r = await playMatch(one, user(1), 1, sweep(one));
  expect(r.swept).toBe(false); // answered from the record
  expect((await dailyGet(one, user(1))).matches).toHaveLength(1);
  await expect(playMatch(one, user(2), 2, miss(one))).rejects.toBeInstanceOf(PlayError);
});

test('bad starts are refused', async () => {
  await expect(playMatch(one, user(1), 1, [0, 1])).rejects.toBeInstanceOf(PlayError);
  await expect(playMatch(one, user(1), 1, [999])).rejects.toBeInstanceOf(PlayError);
  await expect(playMatch(two, user(1), 1, [3, 3])).rejects.toBeInstanceOf(PlayError);
  await expect(playMatch(one, user(1), 4, [0])).rejects.toBeInstanceOf(PlayError);
});

test('sparks 2 day: a sweeping pair is accepted in any order', async () => {
  const [a, b] = sweep(two);
  const r = await playMatch(two, user(1), 1, [b!, a!]);
  expect(r).toMatchObject({ swept: true, sweptOn: 1 });
});

test('20 players sweep at once: one first sweeper, hist 20', async () => {
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => playMatch(one, user(i), 1, sweep(one))));
  expect(rs.filter((r) => r.firstSweeper)).toHaveLength(1);
  const s = await dayStats(one);
  expect(s.hist[1]).toBe(20);
  expect(s.players).toBe(20);
});

test('one player sends the same match 10 times at once: counted once', async () => {
  const rs = await Promise.all(Array.from({ length: 10 }, () => playMatch(one, user(1), 1, sweep(one))));
  expect(rs.every((r) => r.swept)).toBe(true);
  const s = await dayStats(one);
  expect(s.hist[1]).toBe(1);
  expect(s.taps[sweep(one)[0]!]).toBe(1);
});

test('logged out: verified, counted as anon, nothing stored', async () => {
  const r = await playMatch(one, { userId: undefined, username: null }, 1, sweep(one));
  expect(r).toMatchObject({ swept: true, sweptOn: 1, streak: null });
  const s = await dayStats(one);
  expect(s.anon).toBe(1);
  expect(s.players).toBe(0);
});

test('streak: next day +1, gap resets, older puzzle and same day leave it', async () => {
  const d = '2026-12-10';
  expect(await bumpStreak('t2_s', d)).toEqual({ cur: 1, best: 1 });
  expect(await bumpStreak('t2_s', addDays(d, 1))).toEqual({ cur: 2, best: 2 });
  expect(await bumpStreak('t2_s', addDays(d, 1))).toEqual({ cur: 2, best: 2 });
  expect(await bumpStreak('t2_s', d)).toEqual({ cur: 2, best: 2 });
  expect(await bumpStreak('t2_s', addDays(d, 3))).toEqual({ cur: 1, best: 2 });
});

test('post date: mapped posts use their date, others play today', async () => {
  await redis.set('postdate:t3_x', '2026-12-05');
  expect(await postDate('t3_x')).toBe('2026-12-05');
  expect(await postDate('t3_other')).toBe(today());
  expect(await postDate(undefined)).toBe(today());
  expect(dayFor('2020-01-01')).toBeNull();
  expect(today(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12-01');
  expect(today(new Date('2026-12-09T01:00:00Z'))).toBe('2026-12-09');
});

test('daily post: one per date, mapped both ways', async () => {
  const a = await createDailyPost('2026-12-03');
  const b = await createDailyPost('2026-12-03');
  expect(b).toBe(a);
  expect(await redis.get(`postdate:${a}`)).toBe('2026-12-03');
  expect(postTitle('2026-12-03', 3)).toBe('Fuse #3 · Thu 3 Dec');
  await expect(createDailyPost('2020-01-01')).rejects.toThrow();
});
