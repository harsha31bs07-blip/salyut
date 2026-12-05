// Fuse daily play: the server re-runs every match with the shared board rules and records the day.
import { context, reddit, redis, type Comment } from '@devvit/web/server';
import pack from '../fusepack.json';
import { run, type Board } from '../../shared/fuse/board';
import { addDays } from '../../shared/engine/pack';
import type { DailyGet, DayStats, MatchPlay, MyDay, PlayedMatch, Recap, Streak, Sweeper, Tomorrow } from '../../shared/api';
import { GAME_NAME, MATCHES } from '../../shared/api';
import { summary, toResult } from '../../shared/fuse/result';

export interface Day {
  date: string;
  number: number;
  band: string;
  board: Board;
}

const days = new Map(pack.days.map((d, i) => [d.date, { date: d.date, number: i + 1, band: d.band, board: d.board as Board }]));

const first = pack.days[0]!.date;

/** Today's UTC date; before launch, the first puzzle day. */
export const today = (now = new Date()): string => {
  const d = now.toISOString().slice(0, 10);
  return d < first ? first : d;
};

/** The player's Mon..Sun results for the week holding `date` (days after `date` stay null). */
export async function weekOf(date: string, userId: string, now = new Date()): Promise<(number | null)[]> {
  // Results expire 30 days after the last write (on or after their day): older missing ones are unknown, not missed.
  const gone = addDays(today(now), -(RETENTION_SECONDS / 86400 - 1));
  const t = Date.parse(date + 'T00:00:00Z');
  const monday = t - ((new Date(t).getUTCDay() + 6) % 7) * 864e5;
  const dates = Array.from({ length: 7 }, (_, i) => new Date(monday + i * 864e5).toISOString().slice(0, 10));
  return Promise.all(
    dates.map(async (d) => {
      if (!days.has(d)) return -1;
      if (d > date) return null;
      const v = await redis.hGet(k.done(d), userId);
      if (v == null) return d < gone ? -1 : null;
      return Number(v);
    }),
  );
}

/** Pack day for a date, or null outside the pack. */
export const dayFor = (date: string): Day | null => days.get(date) ?? null;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The day after `day`, without positions (null at the end of the pack). */
export function tomorrowOf(day: Day): Tomorrow | null {
  const next = new Date(Date.parse(day.date + 'T00:00:00Z') + 864e5);
  const t = dayFor(next.toISOString().slice(0, 10));
  if (!t) return null;
  const { sparks, pieces } = t.board;
  return { weekday: WEEKDAYS[next.getUTCDay()]!, sparks, pieces: pieces.length, damp: pieces.some((p) => p.damp) };
}

/** Puzzle date of a post (posts made outside the app play today). */
export async function postDate(postId: string | undefined): Promise<string> {
  return (postId && (await redis.get(`postdate:${postId}`))) || today();
}

export interface Who {
  userId: string | undefined;
  username: string | null;
}

export class PlayError extends Error {}

const RETENTION_SECONDS = 30 * 24 * 60 * 60;

const k = {
  plays: (d: string) => `plays:${d}`,
  anon: (d: string) => `anon:${d}`,
  matches: (d: string, u: string) => `m:${d}:${u}`,
  done: (d: string) => `done:${d}`,
  hist: (d: string) => `hist:${d}`,
  taps: (d: string) => `taps:${d}`,
  first: (d: string) => `first:${d}`,
  /** Sweep order: a counter (1 = first sweep), zset userId -> place, hash userId -> {name, on, avatar}. */
  sweepSeq: (d: string) => `sweepn:${d}`,
  sweepOrder: (d: string) => `sweepers:${d}`,
  sweepWho: (d: string) => `sweeper:${d}`,
  avatar: (u: string) => `avatar:${u}`,
  streak: (u: string) => `streak:${u}`,
};

async function myMatches(date: string, userId: string): Promise<PlayedMatch[]> {
  const h = await redis.hGetAll(k.matches(date, userId));
  const out: PlayedMatch[] = [];
  for (let no = 1; h[no]; no++) out.push(JSON.parse(h[no]!) as PlayedMatch);
  return out;
}

async function getStreak(userId: string, date?: string): Promise<Streak | null> {
  const s = await redis.hGetAll(k.streak(userId));
  if (date && s.last !== date && s.last !== addDays(date, -1)) return null;
  return s.cur ? { cur: Number(s.cur), best: Number(s.best) } : null;
}

export async function dailyGet(day: Day, who: Who): Promise<DailyGet> {
  await redis.incrBy(k.plays(day.date), 1);
  await redis.expire(k.plays(day.date), RETENTION_SECONDS);
  const base = { ...day, signedIn: !!who.userId, username: who.username, tomorrow: tomorrowOf(day) };
  if (!who.userId) return { ...base, matches: [], sweptOn: null, streak: null, avatar: null, week: null };
  const [matches, done, streak, avatar, week] = await Promise.all([
    myMatches(day.date, who.userId),
    redis.hGet(k.done(day.date), who.userId),
    getStreak(who.userId),
    who.username ? avatarOf(who.userId, who.username) : null,
    weekOf(day.date, who.userId),
  ]);
  return { ...base, matches, sweptOn: done == null ? null : Number(done), streak, avatar, week };
}

/** The caller's own day for the splash. Unlike dailyGet it does not count a play. Null before the first match. */
export async function myDay(day: Day, who: Who): Promise<MyDay | null> {
  if (!who.userId) return null;
  const matches = await myMatches(day.date, who.userId);
  if (!matches.length) return null;
  const [done, streak] = await Promise.all([redis.hGet(k.done(day.date), who.userId), getStreak(who.userId)]);
  return { date: day.date, board: day.board, matches, sweptOn: done == null ? null : Number(done), streak };
}

/** Validated, sorted, distinct piece indices for one match. */
function checkStarts(board: Board, starts: number[]): number[] {
  const s = [...new Set(starts)].sort((a, b) => a - b);
  if (s.length !== board.sparks || s.length !== starts.length || s.some((i) => !Number.isInteger(i) || i < 0 || i >= board.pieces.length))
    throw new PlayError('bad starts');
  return s;
}

/** Plays match `no` (1..3). Replaying a recorded match returns the same result. */
export async function playMatch(day: Day, who: Who, no: number, starts: number[]): Promise<MatchPlay> {
  const s = checkStarts(day.board, starts);
  if (!Number.isInteger(no) || no < 1 || no > MATCHES) throw new PlayError('bad match number');
  const n = day.board.pieces.length;
  const count = run(day.board, s).count;
  const swept = count === n;
  const ends = swept || no === MATCHES;
  const result = (sweptOn: number | null, firstSweeper = false, streak: Streak | null = null): MatchPlay => ({
    count,
    n,
    swept,
    sweptOn,
    firstSweeper,
    streak,
  });

  if (!who.userId) {
    if (ends) {
      await redis.incrBy(k.anon(day.date), 1);
      await redis.expire(k.anon(day.date), RETENTION_SECONDS);
    }
    return result(ends ? (swept ? no : 0) : null);
  }

  const uid = who.userId;
  const prev = await myMatches(day.date, uid);
  if (prev.length >= no) {
    // A retry of a match already on record: answer from the record, change nothing.
    const m = prev[no - 1]!;
    // Other starts mean another tab played this match first: refuse, so the client reloads the recorded day
    // instead of showing this tap with the other tab's result.
    if (m.starts.join() !== s.join()) throw new PlayError('match already played');
    const done = await redis.hGet(k.done(day.date), uid);
    // A finished day whose first save died before the streak: bumpStreak is idempotent, so the retry repairs it.
    const streak = done == null ? await getStreak(uid) : await bumpStreak(uid, day.date);
    return { ...result(done == null ? null : Number(done), false, streak), count: m.count, swept: m.count === n };
  }
  if (prev.length !== no - 1) throw new PlayError('play matches in order');
  if (prev.some((m) => m.count === n)) throw new PlayError('already swept');

  const added = await redis.hSetNX(k.matches(day.date, uid), String(no), JSON.stringify({ starts: s, count }));
  if (!added) return playMatch(day, who, no, starts);
  await redis.expire(k.matches(day.date, uid), RETENTION_SECONDS);
  if (no === 1) {
    await Promise.all(s.map((i) => redis.hIncrBy(k.taps(day.date), String(i), 1)));
    await redis.expire(k.taps(day.date), RETENTION_SECONDS);
  }
  if (!ends) {
    await redis.expire(k.streak(uid), RETENTION_SECONDS);
    return result(null);
  }

  const sweptOn = swept ? no : 0;
  if (!(await redis.hSetNX(k.done(day.date), uid, String(sweptOn)))) return result(sweptOn, false, await getStreak(uid));
  await redis.expire(k.done(day.date), RETENTION_SECONDS);
  await redis.hIncrBy(k.hist(day.date), String(sweptOn), 1);
  await redis.expire(k.hist(day.date), RETENTION_SECONDS);
  // One atomic counter orders the sweeps, so first place and the "Swept today" list always agree. hSetNX keeps a
  // first sweeper recorded before this counter existed.
  const place = swept ? await redis.incrBy(k.sweepSeq(day.date), 1) : 0;
  if (place) await redis.expire(k.sweepSeq(day.date), RETENTION_SECONDS);
  const firstSweeper = place === 1 && (await redis.hSetNX(k.first(day.date), 'name', who.username ?? 'someone')) === 1;
  let avatar: string | null = null;
  if (firstSweeper) {
    await redis.expire(k.first(day.date), RETENTION_SECONDS);
    avatar = who.username ? await avatarOf(uid, who.username) : null;
    if (avatar) await redis.hSet(k.first(day.date), { avatar });
  } else if (place) avatar = await cachedAvatar(uid); // never call Reddit on the save path
  if (place && who.username) await addSweeper(day.date, uid, place, { name: who.username, on: sweptOn, avatar });
  const streak = await bumpStreak(uid, day.date);
  return result(sweptOn, firstSweeper, streak);
}

/** How many sweepers the result shows by name. */
export const SWEEPERS_SHOWN = 8;

async function addSweeper(date: string, uid: string, place: number, entry: Sweeper): Promise<void> {
  // Only reached once per user and day (behind the done hSetNX). Each key gets its expiry right after its write.
  await redis.hSet(k.sweepWho(date), { [uid]: JSON.stringify(entry) });
  await redis.expire(k.sweepWho(date), RETENTION_SECONDS);
  await redis.zAdd(k.sweepOrder(date), { member: uid, score: place });
  await redis.expire(k.sweepOrder(date), RETENTION_SECONDS);
}

/** The snoovatar URL already cached by dailyGet, without asking Reddit. */
async function cachedAvatar(userId: string): Promise<string | null> {
  return (await redis.get(k.avatar(userId))) || null;
}

async function sweepersOf(date: string): Promise<Sweeper[]> {
  const order = await redis.zRange(k.sweepOrder(date), 0, SWEEPERS_SHOWN - 1, { by: 'rank' });
  if (!order.length) return [];
  const rows = await redis.hMGet(k.sweepWho(date), order.map((o) => o.member));
  const sweepers = rows.flatMap((r) => {
    if (!r) return [];
    try {
      return [JSON.parse(r) as Sweeper];
    } catch {
      return [];
    }
  });
  return sweepers;
}

/** The user's snoovatar URL, cached a day. Null when they have none or Reddit does not answer. */
export async function avatarOf(userId: string, username: string): Promise<string | null> {
  const key = k.avatar(userId);
  const cached = await redis.get(key);
  if (cached !== undefined) return cached || null;
  let url: string | undefined;
  try {
    url = await reddit.getSnoovatarUrl(username);
  } catch (e) {
    // No snoovatar answers 404: remember that for an hour instead of asking on every load.
    console.error('snoovatar not read', e);
    await redis.set(key, '', { expiration: new Date(Date.now() + 60 * 60 * 1000) });
    return null;
  }
  await redis.set(key, url ?? '', { expiration: new Date(Date.now() + 24 * 60 * 60 * 1000) });
  return url ?? null;
}

export const FLAIR_PREFIX = `🎆 ${GAME_NAME}`;
export const flairText = (s: Streak): string => `${FLAIR_PREFIX} · ${s.cur}-day streak`;
/** Exactly a flair this app set (a mod's "🎆 Salyut Champion" is not ours). */
const OURS = new RegExp(`^${FLAIR_PREFIX} · \\d+-day streak$`);

/** Opt-in only: the player taps "Show my streak as flair". Needs a finished current day (a live streak). */
export async function flairMine(day: Day, who: Who): Promise<string | null> {
  if (!who.userId || !who.username) throw new PlayError('log in to set flair');
  const streak = await getStreak(who.userId, day.date);
  if (!streak) throw new PlayError('finish a day first');
  const text = await setStreakFlair(who.username, streak);
  if (text === false) throw new Error('flair not set'); // client shows "try again"
  return text;
}

/**
 * Sets the player's user flair to their streak on this subreddit. Never replaces a flair the player
 * or the mods chose: only an empty flair or our own is overwritten. Best effort: returns null on any failure.
 */
/** The flair text set, null when a flair the player or mods chose was kept, false when Reddit failed. */
export async function setStreakFlair(username: string, streak: Streak): Promise<string | null | false> {
  const text = flairText(streak);
  try {
    const subredditName = context.subredditName;
    if (!subredditName) return false;
    // User.getUserFlairBySubreddit handles "no flair yet" (Subreddit.getUserFlair throws on an empty list).
    const user = await reddit.getUserByUsername(username);
    if (!user) return false;
    const flair = await user.getUserFlairBySubreddit(subredditName);
    const now = flair?.flairText ?? '';
    if (now ? !OURS.test(now) : !!flair?.flairCssClass) return null; // a chosen flair, even a style-only one
    if (now !== text) await reddit.setUserFlair({ subredditName, username, text, backgroundColor: '#b5432f', textColor: 'light' });
    return text;
  } catch (e) {
    console.error('streak flair not set', e);
    return false;
  }
}

/**
 * Daily streak, counted on finishing a day (swept or not). Finishing an older puzzle leaves it alone.
 * One watch/multi/exec, retried when another write raced it.
 */
export async function bumpStreak(userId: string, date: string): Promise<Streak> {
  const key = k.streak(userId);
  for (let tries = 0; tries < 6; tries++) {
    // Jittered backoff: many judges finishing at once contend for transactions (Devvit caps concurrent ones).
    if (tries) await new Promise((r) => setTimeout(r, 20 + Math.random() * 60 * tries));
    let tx: Awaited<ReturnType<typeof redis.watch>>;
    try {
      tx = await redis.watch(key);
    } catch (e) {
      if (tries === 5) throw e;
      continue;
    }
    const s = await redis.hGetAll(key);
    const last = s.last ?? '';
    let cur = Number(s.cur ?? 0);
    let best = Number(s.best ?? 0);
    if (last >= date) {
      await tx.unwatch();
      await redis.expire(key, RETENTION_SECONDS);
      return { cur, best };
    }
    cur = last === addDays(date, -1) ? cur + 1 : 1;
    best = Math.max(best, cur);
    await tx.multi();
    await tx.hSet(key, { cur: String(cur), best: String(best), last: date });
    await tx.expire(key, RETENTION_SECONDS);
    if (await tx.exec()) return { cur, best };
  }
  throw new PlayError('streak busy, try again');
}

export async function scoreComment(day: Day, userId: string): Promise<string> {
  const matches = await myMatches(day.date, userId);
  const result = summary(matches.map((m) => toResult(m, day.board.pieces.length)));
  if (!result) throw new PlayError('finish the day before sharing');
  const score = result.swept ? `swept on match ${result.swept}` : `${Math.round(result.best * 100)}% best`;
  return `${GAME_NAME} #${day.number} · ${score}\n\n${result.rows.split('\n').join('  \n')}`;
}

// The claim and its expiry are set together. Concurrent callers wait for the comment ID.
async function commentOnce(key: string, create: () => Promise<Comment['id']>): Promise<Comment['id']> {
  const claim = `pending:${crypto.randomUUID()}`;
  for (let attempt = 0; attempt < 30; attempt++) {
    let value = await redis.get(key);
    if (!value) {
      await redis.set(key, claim, { nx: true, expiration: new Date(Date.now() + 60_000) });
      value = await redis.get(key);
    }
    if (value?.startsWith('t1_')) return value as Comment['id'];
    if (value === claim) {
      let id;
      try {
        id = await create();
      } catch (e) {
        await redis.del(key);
        throw e;
      }
      await redis.set(key, id, { expiration: new Date(Date.now() + RETENTION_SECONDS * 1000) });
      await redis.expire(key, RETENTION_SECONDS);
      return id;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('comment is still being posted');
}

const STICKY_TEXT = 'Share your Salyut results here 👇';

export function scoreSticky(postId: `t3_${string}`, day?: Day): Promise<Comment['id']> {
  return commentOnce(`sticky:${postId}`, async () => {
    // Recover the app's thread after the cache expires or a failed distinguish.
    const comments = await reddit.getComments({ postId, depth: 1 }).get(25);
    const existing = comments.find((c) => c.parentId === postId && c.authorName === context.appName && c.body.startsWith(STICKY_TEXT));
    const comment = existing ?? await reddit.submitComment({ id: postId, text: day ? await scoreStickyText(day) : STICKY_TEXT, runAs: 'APP' });
    if (!comment.stickied) await comment.distinguish(true);
    return comment.id;
  });
}

export async function shareScore(day: Day, userId: string, postId: `t3_${string}`): Promise<{ id: string }> {
  const key = `share:${day.date}:${userId}`;
  const id = await commentOnce(key, async () => {
    const text = await scoreComment(day, userId);
    const sticky = await scoreSticky(postId, day);
    return (await reddit.submitComment({ id: sticky, text, runAs: 'USER' })).id;
  });
  return { id };
}

/** `roster: false` skips the "Swept today" read for callers that drop it (yesterday's recap). */
export async function dayStats(day: Day, { roster = true } = {}): Promise<DayStats> {
  const [plays, anon, players, hist, taps, first] = await Promise.all([
    redis.get(k.plays(day.date)),
    redis.get(k.anon(day.date)),
    redis.hLen(k.done(day.date)),
    redis.hGetAll(k.hist(day.date)),
    redis.hGetAll(k.taps(day.date)),
    redis.hGetAll(k.first(day.date)),
  ]);
  const sweepers = roster ? await sweepersOf(day.date) : [];
  const h = [0, 1, 2, 3].map((i) => Number(hist[i] ?? 0)) as DayStats['hist'];
  return {
    date: day.date,
    plays: Number(plays ?? 0),
    players,
    anon: Number(anon ?? 0),
    hist: h,
    taps: day.board.pieces.map((_, i) => Number(taps[i] ?? 0)),
    firstSweeper: first.name ?? null,
    firstAvatar: first.avatar ?? null,
    sweepers,
    // From the histogram, so sweeps from before the list existed (or without a username) still count as "+N more".
    sweeperCount: h[1] + h[2] + h[3],
    sparks: day.board.sparks,
    pieces: day.board.pieces.length,
  };
}

async function yesterdayRecap(day: Day): Promise<Recap['yesterday']> {
  const previous = dayFor(addDays(day.date, -1));
  if (!previous) return null;
  const stats = await dayStats(previous, { roster: false });
  // Signed-in finishers only: the sweep counts (hist) never include logged-out players.
  const players = stats.players;
  if (!players) return null;
  const swept = stats.hist[1] + stats.hist[2] + stats.hist[3];
  return { number: previous.number, players, sweptPct: Math.round(100 * swept / players), firstSweeper: stats.firstSweeper, firstAvatar: stats.firstAvatar };
}

export async function recap(day: Day, who: Who): Promise<Recap> {
  const [yesterday, streak] = await Promise.all([
    yesterdayRecap(day),
    who.userId ? getStreak(who.userId, day.date) : null,
  ]);
  return { date: day.date, yesterday, streak, tomorrow: tomorrowOf(day) };
}

async function scoreStickyText(day: Day): Promise<string> {
  const yesterday = await yesterdayRecap(day);
  if (!yesterday) return STICKY_TEXT;
  const { number, players, sweptPct, firstSweeper } = yesterday;
  const first = firstSweeper ? `, first sweep by u/${firstSweeper}` : '';
  return `${STICKY_TEXT}\n\nYesterday's ${GAME_NAME} #${number}: ${players} played, ${sweptPct}% swept${first}.`;
}
