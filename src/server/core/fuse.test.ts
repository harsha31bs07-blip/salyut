import { describe, expect, vi } from 'vitest';
import { context, reddit, redis, runWithContext, type Comment } from '@devvit/web/server';
import { test } from '../test';
import { appRouter } from '../trpc';
import pack from '../fusepack.json';
import { run, type Board } from '../../shared/fuse/board';
import { addDays } from '../../shared/engine/pack';
import { bumpStreak, dailyGet, dayFor, dayStats, flairMine, flairText, myDay, playMatch, PlayError, postDate, recap, setStreakFlair, shareScore, today, tomorrowOf, weekOf, type Day } from './fuse';
import { createDailyPost, ensureTodayPost, postTitle } from './post';
import { teaser } from '../../shared/api';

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
const postId = 't3_fuse';

function mockScoreThread(comments: Pick<Comment, 'id' | 'parentId' | 'authorName' | 'body' | 'stickied'>[] = []) {
  const distinguish = vi.fn<Comment['distinguish']>().mockResolvedValue(undefined);
  vi.spyOn(reddit, 'getComments').mockReturnValue({ get: async () => comments } as unknown as ReturnType<typeof reddit.getComments>);
  const submit = vi.spyOn(reddit, 'submitComment').mockImplementation(async ({ runAs }) => (
    runAs === 'APP' ? { id: 't1_sticky', distinguish } : { id: 't1_score' }
  ) as unknown as Comment);
  return { distinguish, submit };
}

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

test('replaying a recorded match changes nothing; other starts or a skipped match are refused', async () => {
  await playMatch(one, user(1), 1, miss(one));
  const r = await playMatch(one, user(1), 1, miss(one));
  expect(r.swept).toBe(false); // answered from the record
  // A second tab that tapped a sweep for the same match must not be told it swept.
  await expect(playMatch(one, user(1), 1, sweep(one))).rejects.toThrow('match already played');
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
  // first place and the list come from one counter, so they agree under concurrency
  expect(s.sweepers[0]!.name).toBe(s.firstSweeper);
  expect(new Set(s.sweepers.map((x) => x.name)).size).toBe(8);
  expect(s.sweeperCount).toBe(20);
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

test('recap has no yesterday before the pack or before anyone finished', async () => {
  expect(await recap(one, user(1))).toEqual({ date: one.date, yesterday: null, streak: null, tomorrow: tomorrowOf(one) });
  const next = dayFor(addDays(one.date, 1))!;
  expect(await recap(next, user(1))).toEqual({ date: next.date, yesterday: null, streak: null, tomorrow: tomorrowOf(next) });
});

test('week card reads Mon..Sun of the puzzle week and leaves later days empty', async () => {
  const who = user(1);
  // Dec 1 2026 is a Tuesday: Monday Nov 30 has no board (-1), Wednesday on is later than the puzzle
  await dailyGet(one, who);
  await playMatch(one, who, 1, sweep(one));
  expect(await weekOf(one.date, who.userId!)).toEqual([-1, 1, null, null, null, null, null]);
  // A month on, results past the 30-day retention are unknown (-1), not missed.
  expect(await weekOf('2026-12-04', 't2_nobody', new Date('2027-01-02T12:00:00Z'))).toEqual([-1, -1, -1, -1, null, null, null]);
  const thu = dayFor(addDays(one.date, 2))!;
  for (let no = 1; no <= 3; no++) await playMatch(thu, who, no, miss(thu));
  expect((await dailyGet(thu, who)).week).toEqual([-1, 1, null, 0, null, null, null]);
  // the pack ends Wed Mar 31 2027: Thu-Sun of that week have no board
  const lastDay = dayFor(pack.days.at(-1)!.date)!;
  expect((await weekOf(lastDay.date, who.userId!)).slice(3)).toEqual([-1, -1, -1, -1]);
  expect((await dailyGet(thu, { userId: undefined, username: null })).week).toBeNull();
});

test('tomorrow teaser names the weekday and mechanic, never positions, and stops at the pack end', () => {
  const fri = dayFor('2026-12-04')!;
  const sat = dayFor('2026-12-05')!;
  expect(tomorrowOf(fri)).toEqual({ weekday: 'Saturday', sparks: 2, pieces: sat.board.pieces.length, damp: sat.board.pieces.some((p) => p.damp) });
  expect(teaser(tomorrowOf(fri)!)).toMatch(/^Tomorrow: Saturday · two sparks · \d+ pieces/);
  expect(tomorrowOf(dayFor(pack.days.at(-1)!.date)!)).toBeNull();
});

test('recap reports yesterday’s finishers and first sweep without counting a play', async () => {
  const who = user(1);
  const day = dayFor(addDays(one.date, 1))!;
  const avatar = 'https://i.redd.it/snoovatar/avatars/x.png';
  vi.spyOn(reddit, 'getSnoovatarUrl').mockResolvedValue(avatar);
  await dailyGet(one, who);
  await playMatch(one, who, 1, sweep(one));
  for (let no = 1; no <= 3; no++) await playMatch(one, user(2), no, miss(one));

  expect(await recap(day, who)).toEqual({
    date: day.date,
    yesterday: { number: one.number, players: 2, sweptPct: 50, firstSweeper: who.username, firstAvatar: avatar },
    streak: { cur: 1, best: 1 },
    tomorrow: tomorrowOf(day),
  });
  expect(Number(await redis.get(`plays:${one.date}`))).toBe(1);
  expect(await redis.get(`plays:${day.date}`)).toBeFalsy();

  await playMatch(one, { userId: undefined, username: null }, 1, sweep(one));
  await redis.set(`postdate:${postId}`, day.date);
  await runWithContext({ ...context, postId, userId: undefined }, async () => {
    expect(await appRouter.createCaller({}).stats.recap()).toMatchObject({
      // a logged-out sweep is not in the signed-in sweep counts, so it stays out of both numbers
      yesterday: { number: one.number, players: 2, sweptPct: 50 },
      streak: null,
    });
  });
});

test('recap only shows a streak last updated today or yesterday', async () => {
  const who = user(1);
  await bumpStreak(who.userId, one.date);
  expect((await recap(one, who)).streak).toEqual({ cur: 1, best: 1 });
  expect((await recap(dayFor(addDays(one.date, 1))!, who)).streak).toEqual({ cur: 1, best: 1 });
  expect((await recap(dayFor(addDays(one.date, 2))!, who)).streak).toBeNull();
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

test('match.play rejects a stale puzzle date without recording the match', async () => {
  const caller = appRouter.createCaller({});
  await redis.set(`postdate:${postId}`, one.date);
  await runWithContext({ ...context, postId }, async () => {
    const starts = sweep(one);
    await expect(caller.match.play({ no: 1, starts, date: '2026-12-02' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'puzzle changed',
    });
    expect(await redis.hGetAll(`m:${one.date}:${context.userId}`)).toEqual({});
    expect(await dayStats(one)).toMatchObject({ players: 0, anon: 0, hist: [0, 0, 0, 0], firstSweeper: null });
    await expect(caller.match.play({ no: 1, starts, date: one.date })).resolves.toMatchObject({ sweptOn: 1 });
  });
});

test('daily post: one per date, mapped both ways', async () => {
  const { distinguish, submit } = mockScoreThread();
  const submitPost = vi.spyOn(reddit, 'submitCustomPost');
  const [a, b] = await Promise.all([createDailyPost('2026-12-03'), createDailyPost('2026-12-03')]);
  expect(submitPost).toHaveBeenCalledTimes(1);
  expect(a).toMatch(/^t3_/);
  expect(b).toBe(a);
  expect(await redis.get('daypost:2026-12-03')).toBe(a);
  expect(await redis.get(`postdate:${a}`)).toBe('2026-12-03');
  expect(postTitle('2026-12-03', 3)).toBe('Salyut #3 · Thu 3 Dec');
  expect(submit).toHaveBeenCalledExactlyOnceWith({ id: a, text: 'Share your Salyut results here 👇', runAs: 'APP' });
  expect(distinguish).toHaveBeenCalledExactlyOnceWith(true);
  await expect(createDailyPost('2020-01-01')).rejects.toThrow();
});

test('opening an older post creates a missing today post once, never for today or the past', async () => {
  mockScoreThread();
  const submitPost = vi.spyOn(reddit, 'submitCustomPost');
  const now = new Date('2026-12-03T09:00:00Z');
  await ensureTodayPost('2026-12-03', now);
  expect(submitPost).not.toHaveBeenCalled();
  await Promise.all([ensureTodayPost('2026-12-01', now), ensureTodayPost('2026-12-02', now)]);
  await ensureTodayPost('2026-12-01', now);
  expect(submitPost).toHaveBeenCalledTimes(1);
  expect(await redis.get('daypost:2026-12-03')).toMatch(/^t3_/);
  await ensureTodayPost('2026-12-01', new Date('2020-01-01T00:00:00Z'));
  expect(submitPost).toHaveBeenCalledTimes(1);
});

test('daily post opens the score thread with yesterday’s recap', async () => {
  const { submit } = mockScoreThread();
  await playMatch(one, user(1), 1, sweep(one));
  const id = await createDailyPost(addDays(one.date, 1));
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    id,
    text: "Share your Salyut results here 👇\n\nYesterday's Salyut #1: 1 played, 100% swept, first sweep by u/u1.",
    runAs: 'APP',
  });
});

test('score share previews the saved result and posts it once as a reply to the sticky', async () => {
  const { distinguish, submit } = mockScoreThread();
  const caller = appRouter.createCaller({});
  await redis.set(`postdate:${postId}`, one.date);
  await runWithContext({ ...context, postId }, async () => {
    await caller.match.play({ no: 1, starts: sweep(one) });
    const text = `Salyut #1 · swept on match 1\n\n🟨🟨🟨🟨🟨🟨 ${one.board.pieces.length}/${one.board.pieces.length} 🎆`;
    expect(await caller.comment.preview()).toBe(text);
    expect(submit).not.toHaveBeenCalled();
    expect(await caller.comment.share()).toEqual({ id: 't1_score' });
    expect(await caller.comment.share()).toEqual({ id: 't1_score' });
    expect(submit.mock.calls).toEqual([
      [{ id: postId, text: 'Share your Salyut results here 👇', runAs: 'APP' }],
      [{ id: 't1_sticky', text, runAs: 'USER' }],
    ]);
    expect(distinguish).toHaveBeenCalledExactlyOnceWith(true);
  });
});

test('score share rejects missing and unfinished results and requires login', async () => {
  const { submit } = mockScoreThread();
  const caller = appRouter.createCaller({});
  await redis.set(`postdate:${postId}`, one.date);
  await runWithContext({ ...context, postId }, async () => {
    await expect(caller.comment.share()).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await caller.match.play({ no: 1, starts: miss(one) });
    await expect(caller.comment.share()).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
  await runWithContext({ ...context, postId, userId: undefined }, async () => {
    await expect(caller.comment.share()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
  expect(submit).not.toHaveBeenCalled();
});

test('a finished day without a sweep shares the best percentage and all three rows', async () => {
  const { submit } = mockScoreThread();
  const who = user(1);
  const start = miss(one);
  for (let no = 1; no <= 3; no++) await playMatch(one, who, no, start);
  await shareScore(one, who.userId, postId);
  const best = run(one.board, start).count / one.board.pieces.length;
  const filled = Math.round(best * 6);
  const row = '🟧'.repeat(filled) + '⬛'.repeat(6 - filled) + ` ${run(one.board, start).count}/${one.board.pieces.length}`;
  expect(submit).toHaveBeenLastCalledWith({
    id: 't1_sticky',
    text: `Salyut #1 · ${Math.round(best * 100)}% best\n\n${row}  \n${row}  \n${row}`,
    runAs: 'USER',
  });
});

test('concurrent shares create one sticky and one reply per player', async () => {
  const { distinguish, submit } = mockScoreThread();
  const players = [user(1), user(2)];
  await Promise.all(players.map((who) => playMatch(one, who, 1, sweep(one))));
  const shares = await Promise.all([...players, players[0]!].map((who) => shareScore(one, who.userId, postId)));
  expect(shares).toEqual(Array(3).fill({ id: 't1_score' }));
  expect(submit.mock.calls.filter(([options]) => options.runAs === 'APP')).toHaveLength(1);
  expect(submit.mock.calls.filter(([options]) => options.runAs === 'USER')).toHaveLength(2);
  expect(distinguish).toHaveBeenCalledExactlyOnceWith(true);
});

test.each([
  'Share your Salyut results here 👇',
  "Share your Salyut results here 👇\n\nYesterday's Salyut #1: 1 played, 100% swept, first sweep by u/u1.",
])('share reuses the app sticky on a Redis cache miss: %s', async (body) => {
  const { distinguish, submit } = mockScoreThread([{
    id: 't1_existing',
    parentId: postId,
    authorName: context.appName,
    body,
    stickied: true,
  }]);
  const who = user(1);
  await playMatch(one, who, 1, sweep(one));
  await shareScore(one, who.userId, postId);
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    id: 't1_existing',
    text: `Salyut #1 · swept on match 1\n\n🟨🟨🟨🟨🟨🟨 ${one.board.pieces.length}/${one.board.pieces.length} 🎆`,
    runAs: 'USER',
  });
  expect(distinguish).not.toHaveBeenCalled();
});

test('player and per-day stat keys expire within 30 days after writes', async () => {
  mockScoreThread();
  const who = user(1);
  const { date } = one;
  await dailyGet(one, who);
  await playMatch(one, { userId: undefined, username: null }, 1, sweep(one));
  await playMatch(one, who, 1, sweep(one));
  await shareScore(one, who.userId, postId);
  const keys = [
    `m:${date}:${who.userId}`, `done:${date}`, `first:${date}`, `streak:${who.userId}`,
    `share:${date}:${who.userId}`, `sticky:${postId}`, `plays:${date}`, `anon:${date}`, `hist:${date}`, `taps:${date}`,
    `sweepn:${date}`, `sweepers:${date}`, `sweeper:${date}`,
  ];
  for (const key of keys) {
    const expiresAt = await redis.expireTime(key);
    const now = Math.round(Date.now() / 1000); // The Devvit test store rounds EXPIRETIME to whole seconds.
    expect(expiresAt, key).toBeGreaterThan(now);
    expect(expiresAt, key).toBeLessThanOrEqual(now + 30 * 24 * 60 * 60);
  }

  const streak = `streak:${who.userId}`;
  await redis.expire(streak, 10);
  const oldExpiry = await redis.expireTime(streak);
  await playMatch({ ...one, date: addDays(date, 1) }, who, 1, miss(one));
  expect(await redis.expireTime(streak)).toBeGreaterThan(oldExpiry);
});

test('myDay: null before a match, then the own matches and result, never counting a play', async () => {
  const who = user(1);
  expect(await myDay(one, who)).toBeNull();
  expect(await myDay(one, { userId: undefined, username: null })).toBeNull();
  await playMatch(one, who, 1, miss(one));
  expect(await myDay(one, who)).toMatchObject({ date: one.date, matches: [{ starts: miss(one) }], sweptOn: null });
  await playMatch(one, who, 2, sweep(one));
  expect(await myDay(one, who)).toMatchObject({ sweptOn: 2, streak: { cur: 1 } });
  expect(JSON.stringify(await myDay(one, who))).not.toContain('sweeps');
  expect(await redis.get('plays:2026-12-01')).toBeFalsy();
});

describe('streak flair', () => {
  const setup = (current: string | undefined, flairCssClass?: string) => {
    vi.spyOn(reddit, 'getUserByUsername').mockResolvedValue({
      getUserFlairBySubreddit: async () => (current === undefined ? undefined : { user: 'u1', flairText: current, flairCssClass }),
    } as unknown as Awaited<ReturnType<typeof reddit.getUserByUsername>>);
    return vi.spyOn(reddit, 'setUserFlair').mockResolvedValue(undefined);
  };
  const streak = { cur: 4, best: 6 };

  test('sets an empty flair', async () => {
    const set = setup(undefined);
    await runWithContext({ subredditName: 'salyut_dev' } as never, async () => {
      expect(await setStreakFlair('u1', streak)).toBe(flairText(streak));
    });
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ subredditName: 'salyut_dev', username: 'u1', text: '🎆 Salyut · 4-day streak' }));
  });

  test('updates our own flair but never replaces one the user or mods chose', async () => {
    let set = setup('🎆 Salyut · 3-day streak');
    await runWithContext({ subredditName: 'salyut_dev' } as never, async () => {
      expect(await setStreakFlair('u1', streak)).toBe(flairText(streak));
    });
    expect(set).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    set = setup('Verified chef');
    await runWithContext({ subredditName: 'salyut_dev' } as never, async () => {
      expect(await setStreakFlair('u1', streak)).toBeNull();
    });
    expect(set).not.toHaveBeenCalled();
  });

  test('our own flair is matched exactly: a mod flair that starts like ours is kept', async () => {
    const set = setup('🎆 Salyut Champion');
    await runWithContext({ subredditName: 'salyut_dev' } as never, async () => {
      expect(await setStreakFlair('u1', streak)).toBeNull();
    });
    expect(set).not.toHaveBeenCalled();
  });

  test('a style-only flair (CSS class, no text) is kept', async () => {
    const set = setup('', 'gold');
    await runWithContext({ subredditName: 'salyut_dev' } as never, async () => {
      expect(await setStreakFlair('u1', streak)).toBeNull();
    });
    expect(set).not.toHaveBeenCalled();
  });

  test('finishing never touches flair; the opt-in sets it only with a live streak', async () => {
    const set = setup('');
    await runWithContext({ subredditName: 'salyut_dev' } as never, async () => {
      await expect(flairMine(one, user(1))).rejects.toThrow('finish a day first');
      await playMatch(one, user(1), 1, sweep(one));
      expect(set).not.toHaveBeenCalled();
      expect(await flairMine(one, user(1))).toBe('🎆 Salyut · 1-day streak');
      await expect(flairMine(one, { userId: undefined, username: null })).rejects.toThrow('log in');
    });
    expect(set).toHaveBeenCalledTimes(1);
  });

  test('a failing flair call never breaks the play', async () => {
    vi.spyOn(reddit, 'getUserByUsername').mockRejectedValue(new Error('no flair scope'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runWithContext({ subredditName: 'salyut_dev' } as never, async () => {
      expect(await setStreakFlair('u1', streak)).toBe(false); // failed, not "kept"
    });
  });
});

test('first sweeper keeps a snoovatar for the stats', async () => {
  vi.spyOn(reddit, 'getSnoovatarUrl').mockResolvedValue('https://i.redd.it/snoovatar/avatars/x.png');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await playMatch(one, user(7), 1, sweep(one));
  expect(await dayStats(one)).toMatchObject({ firstSweeper: 'u7', firstAvatar: 'https://i.redd.it/snoovatar/avatars/x.png' });
});

test('swept today lists logged-in sweepers in order with match and snoovatar, first few only', async () => {
  vi.spyOn(reddit, 'getSnoovatarUrl').mockImplementation(async (name) => (name === 'u2' ? undefined : `https://i.redd.it/${name}.png`));
  await playMatch(one, user(1), 1, sweep(one));
  await playMatch(one, user(2), 1, miss(one));
  await playMatch(one, user(2), 2, sweep(one));
  for (let i = 3; i <= 3; i++) {
    await playMatch(one, user(i), 1, miss(one));
    await playMatch(one, user(i), 2, miss(one));
    await playMatch(one, user(i), 3, miss(one)); // no sweep: not listed
  }
  await playMatch(one, { userId: undefined, username: null }, 1, sweep(one)); // logged out: not listed
  const s = await dayStats(one);
  expect(s.sweepers).toEqual([
    { name: 'u1', on: 1, avatar: 'https://i.redd.it/u1.png' },
    { name: 'u2', on: 2, avatar: null },
  ]);
  expect(s.sweeperCount).toBe(2);
  await playMatch(one, user(1), 1, sweep(one)); // a replay adds nothing
  expect((await dayStats(one)).sweeperCount).toBe(2);
  for (let i = 10; i < 20; i++) await playMatch(one, user(i), 1, sweep(one));
  const many = await dayStats(one);
  expect(many.sweepers).toHaveLength(8);
  expect(many.sweepers[0]!.name).toBe('u1');
  expect(many.sweeperCount).toBe(12);
});

test('a later sweeper uses the cached snoovatar and never calls Reddit while saving', async () => {
  const api = vi.spyOn(reddit, 'getSnoovatarUrl').mockResolvedValue('https://i.redd.it/first.png');
  await playMatch(one, user(1), 1, sweep(one));
  expect(api).toHaveBeenCalledTimes(1); // the first sweeper only
  await redis.set('avatar:t2_u2', 'https://i.redd.it/u2.png');
  await playMatch(one, user(2), 1, sweep(one));
  await playMatch(one, user(3), 1, sweep(one)); // cold cache: no avatar, no call
  expect(api).toHaveBeenCalledTimes(1);
  expect((await dayStats(one)).sweepers.map((x) => x.avatar)).toEqual(['https://i.redd.it/first.png', 'https://i.redd.it/u2.png', null]);
});

test('a first sweeper recorded before the list existed keeps first place', async () => {
  await redis.hSet(`first:${one.date}`, { name: 'early' });
  await redis.hIncrBy(`hist:${one.date}`, '1', 1);
  const r = await playMatch(one, user(1), 1, sweep(one));
  expect(r.firstSweeper).toBe(false);
  const s = await dayStats(one);
  expect(s).toMatchObject({ firstSweeper: 'early', sweeperCount: 2 });
  expect(s.sweepers.map((x) => x.name)).toEqual(['u1']);
});

test('stats name today’s mode for the feed; yesterday’s recap skips the list', async () => {
  expect(await dayStats(one)).toMatchObject({ sparks: 1, pieces: one.board.pieces.length });
  expect(await dayStats(two)).toMatchObject({ sparks: 2 });
  await playMatch(one, user(1), 1, sweep(one));
  expect((await dayStats(one, { roster: false })).sweepers).toEqual([]);
});

test('a retried finish repairs a streak the first save never wrote', async () => {
  await playMatch(one, user(1), 1, sweep(one));
  await redis.del('streak:t2_u1'); // the first save died after recording the finish
  const r = await playMatch(one, user(1), 1, sweep(one));
  expect(r).toMatchObject({ sweptOn: 1, streak: { cur: 1, best: 1 } });
  expect((await playMatch(one, user(1), 1, sweep(one))).streak).toEqual({ cur: 1, best: 1 }); // idempotent
});
