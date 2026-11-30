// Fuse daily play: the server re-runs every match with the shared board rules and records the day.
import { redis } from '@devvit/web/server';
import pack from '../fusepack.json';
import { run, type Board } from '../../shared/fuse/board';
import { addDays } from '../../shared/engine/pack';
import type { DailyGet, DayStats, MatchPlay, PlayedMatch, Streak } from '../../shared/api';
import { MATCHES } from '../../shared/api';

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

/** Pack day for a date, or null outside the pack. */
export const dayFor = (date: string): Day | null => days.get(date) ?? null;

/** Puzzle date of a post (posts made outside the app play today). */
export async function postDate(postId: string | undefined): Promise<string> {
  return (postId && (await redis.get(`postdate:${postId}`))) || today();
}

export interface Who {
  userId: string | undefined;
  username: string | null;
}

export class PlayError extends Error {}

const k = {
  plays: (d: string) => `plays:${d}`,
  anon: (d: string) => `anon:${d}`,
  matches: (d: string, u: string) => `m:${d}:${u}`,
  done: (d: string) => `done:${d}`,
  hist: (d: string) => `hist:${d}`,
  taps: (d: string) => `taps:${d}`,
  first: (d: string) => `first:${d}`,
  streak: (u: string) => `streak:${u}`,
};

async function myMatches(date: string, userId: string): Promise<PlayedMatch[]> {
  const h = await redis.hGetAll(k.matches(date, userId));
  const out: PlayedMatch[] = [];
  for (let no = 1; h[no]; no++) out.push(JSON.parse(h[no]!) as PlayedMatch);
  return out;
}

async function getStreak(userId: string): Promise<Streak | null> {
  const s = await redis.hGetAll(k.streak(userId));
  return s.cur ? { cur: Number(s.cur), best: Number(s.best) } : null;
}

export async function dailyGet(day: Day, who: Who): Promise<DailyGet> {
  await redis.incrBy(k.plays(day.date), 1);
  const base = { ...day, username: who.username };
  if (!who.userId) return { ...base, matches: [], sweptOn: null, streak: null };
  const [matches, done, streak] = await Promise.all([
    myMatches(day.date, who.userId),
    redis.hGet(k.done(day.date), who.userId),
    getStreak(who.userId),
  ]);
  return { ...base, matches, sweptOn: done == null ? null : Number(done), streak };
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
    if (ends) await redis.incrBy(k.anon(day.date), 1);
    return result(ends ? (swept ? no : 0) : null);
  }

  const uid = who.userId;
  const prev = await myMatches(day.date, uid);
  if (prev.length >= no) {
    // A retry of a match already on record: answer from the record, change nothing.
    const m = prev[no - 1]!;
    const done = await redis.hGet(k.done(day.date), uid);
    return { ...result(done == null ? null : Number(done), false, await getStreak(uid)), count: m.count, swept: m.count === n };
  }
  if (prev.length !== no - 1) throw new PlayError('play matches in order');
  if (prev.some((m) => m.count === n)) throw new PlayError('already swept');

  const added = await redis.hSetNX(k.matches(day.date, uid), String(no), JSON.stringify({ starts: s, count }));
  if (!added) return playMatch(day, who, no, starts);
  if (no === 1) await Promise.all(s.map((i) => redis.hIncrBy(k.taps(day.date), String(i), 1)));
  if (!ends) return result(null);

  const sweptOn = swept ? no : 0;
  if (!(await redis.hSetNX(k.done(day.date), uid, String(sweptOn)))) return result(sweptOn, false, await getStreak(uid));
  await redis.hIncrBy(k.hist(day.date), String(sweptOn), 1);
  const firstSweeper = swept && (await redis.hSetNX(k.first(day.date), 'name', who.username ?? 'someone')) === 1;
  return result(sweptOn, firstSweeper, await bumpStreak(uid, day.date));
}

/**
 * Daily streak, counted on finishing a day (swept or not). Finishing an older puzzle leaves it alone.
 * One watch/multi/exec, retried when another write raced it.
 */
export async function bumpStreak(userId: string, date: string): Promise<Streak> {
  const key = k.streak(userId);
  for (let tries = 0; tries < 3; tries++) {
    const tx = await redis.watch(key);
    const s = await redis.hGetAll(key);
    const last = s.last ?? '';
    let cur = Number(s.cur ?? 0);
    let best = Number(s.best ?? 0);
    if (last >= date) {
      await tx.unwatch();
      return { cur, best };
    }
    cur = last === addDays(date, -1) ? cur + 1 : 1;
    best = Math.max(best, cur);
    await tx.multi();
    await tx.hSet(key, { cur: String(cur), best: String(best), last: date });
    if (await tx.exec()) return { cur, best };
  }
  throw new PlayError('streak busy, try again');
}

export async function dayStats(day: Day): Promise<DayStats> {
  const [plays, anon, players, hist, taps, first] = await Promise.all([
    redis.get(k.plays(day.date)),
    redis.get(k.anon(day.date)),
    redis.hLen(k.done(day.date)),
    redis.hGetAll(k.hist(day.date)),
    redis.hGetAll(k.taps(day.date)),
    redis.hGet(k.first(day.date), 'name'),
  ]);
  return {
    date: day.date,
    plays: Number(plays ?? 0),
    players,
    anon: Number(anon ?? 0),
    hist: [0, 1, 2, 3].map((i) => Number(hist[i] ?? 0)) as DayStats['hist'],
    taps: day.board.pieces.map((_, i) => Number(taps[i] ?? 0)),
    firstSweeper: first ?? null,
  };
}
