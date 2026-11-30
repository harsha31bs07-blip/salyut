// The daily pack: one generated kit per UTC date, with all of its ways. The ways are server-only data.

import { checkKit, isSolved, type Kit } from './kit';
import { canon, designFromCanon, difficulty, kitKey, makeSolver, solve } from './solve';
import { bandFor, generate, hashSeed, passes, type GenerateOptions } from './generate';

export interface PackDay {
  /** UTC date, YYYY-MM-DD. */
  date: string;
  /** Name of the band it was generated for. */
  band: string;
  kit: Kit;
  /** Every full hanging, balanced or not (for the share). */
  hangings: number;
  /** Canon of every way, sorted. */
  ways: string[];
}

export interface Pack {
  /** Days from this date on meet the current BANDS (older days were made with earlier bands). */
  bandsFrom: string;
  days: PackDay[];
}

/** A kit may not repeat within this many days. */
export const AVOID_DAYS = 90;
const DAY_MS = 86_400_000;

export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);

export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);

/** Seed for a date; `attempt` goes above 0 only when a seed finds nothing. */
export const seedFor = (date: string, attempt = 0): number => hashSeed(`thimble ${date} ${attempt}`);

/** Does a day meet the band of its weekday? */
export function dayPasses(day: PackDay): boolean {
  const band = bandFor(day.date);
  return day.band === band.name && passes(day.kit, difficulty({ ways: day.ways, hangings: day.hangings }), band);
}

export interface BuildOptions extends Pick<GenerateOptions, 'maxTries' | 'candidates' | 'solver' | 'quick'> {
  onDay?: (day: PackDay, info: { tries: number; ms: number; attempt: number }) => void;
}

/** Generates the dates from..to (inclusive) after `prior`, avoiding kits used in the AVOID_DAYS before each date. */
export function buildDays(prior: readonly PackDay[], from: string, to: string, opts: BuildOptions = {}): PackDay[] {
  const solver = opts.solver ?? makeSolver();
  const quick = opts.quick ?? makeSolver({ count: false });
  const all = [...prior];
  const out: PackDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const band = bandFor(date);
    const avoid = new Set(all.filter((d) => daysBetween(d.date, date) <= AVOID_DAYS).map((d) => kitKey(d.kit)));
    let day: PackDay | null = null;
    for (let attempt = 0; attempt < 3 && !day; attempt++) {
      const t0 = Date.now();
      const g = generate(seedFor(date, attempt), band, { ...opts, avoid, solver, quick });
      if (!g) continue;
      day = { date, band: band.name, kit: g.kit, hangings: g.sol.hangings, ways: g.sol.ways };
      opts.onDay?.(day, { tries: g.tries, ms: Date.now() - t0, attempt });
    }
    if (!day) throw new Error(`no ${band.name} kit found for ${date}`);
    all.push(day);
    out.push(day);
  }
  return out;
}

/** Problems with a pack (empty = good). Every way is checked to balance; `solveEvery: n` also re-solves every n-th day. */
export function checkPack(pack: Pack, opts: { solveEvery?: number; solver?: ReturnType<typeof makeSolver> } = {}): string[] {
  const bad: string[] = [];
  const last = new Map<string, string>();
  const solver = opts.solver ?? makeSolver();
  for (const [i, day] of pack.days.entries()) {
    const at = day.date + ': ';
    const prev = pack.days[i - 1];
    if (prev && day.date !== addDays(prev.date, 1)) bad.push(at + 'does not follow ' + prev.date);
    const kitError = checkKit(day.kit);
    if (kitError) {
      bad.push(at + 'bad kit (' + kitError + ')');
      continue;
    }
    const key = kitKey(day.kit);
    const seen = last.get(key);
    if (seen && daysBetween(seen, day.date) <= AVOID_DAYS) bad.push(at + 'repeats the kit of ' + seen);
    last.set(key, day.date);
    if (day.ways.some((w, j) => j > 0 && w <= day.ways[j - 1]!)) bad.push(at + 'ways not sorted and distinct');
    for (const w of day.ways) {
      const d = designFromCanon(day.kit, w);
      if (!d || !isSolved(day.kit, d) || canon(day.kit, d) !== w) bad.push(at + 'way does not balance: ' + w);
    }
    if (day.date >= pack.bandsFrom && !dayPasses(day)) bad.push(at + 'misses the ' + bandFor(day.date).name + ' band');
    if (opts.solveEvery && i % opts.solveEvery === 0) {
      const sol = solve(day.kit, solver);
      if (sol.ways.join(' ') !== day.ways.join(' ') || sol.hangings !== day.hangings) bad.push(at + 'ways differ from the solver');
    }
  }
  return bad;
}
