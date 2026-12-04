// Writes the Fuse daily pack (src/server/fusepack.json).
//   node --import ./tools/ts-ext.mjs tools/fusepack.ts [--from 2026-12-01] [--to 2027-03-31] [--keep-before DATE]
// Days before --keep-before (default: tomorrow, UTC) are kept from the existing file, so a published board never changes.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import {
  bandForDate,
  boardKey,
  checkBoard,
  edges,
  generateFuse,
  meets,
  run,
  seedFor,
  solve,
  type Board,
} from '../src/shared/fuse/index';
import { hashSeed, rng } from '../src/shared/engine/generate';

export interface FuseDay {
  date: string;
  band: string;
  board: Board;
  /** Winning matches (piece index lists). */
  sweeps: number[][];
  best: number;
  median: number;
  waves: number;
}

const { values: a } = parseArgs({
  options: {
    from: { type: 'string', default: '2026-12-01' },
    to: { type: 'string', default: '2027-03-31' },
    'keep-before': { type: 'string' },
    out: { type: 'string', default: 'src/server/fusepack.json' },
  },
});

const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// Days up to today (UTC) are live or published: always kept, whatever --keep-before says.
const tomorrow = addDays(new Date().toISOString().slice(0, 10), 1);
const keepBefore = a['keep-before'] && a['keep-before'] > tomorrow ? a['keep-before'] : tomorrow;
const old: FuseDay[] = existsSync(a.out!) ? (JSON.parse(readFileSync(a.out!, 'utf8')) as { days: FuseDay[] }).days : [];
const byDate = new Map(old.filter((d) => d.date < keepBefore).map((d) => [d.date, d]));
// The server numbers puzzles by position in the pack, so published days must stay first and unchanged.
if (old.length && a.from! > old[0]!.date) {
  console.error(`--from ${a.from} would drop published days from ${old[0]!.date}; nothing written`);
  process.exit(1);
}

const days: FuseDay[] = [];
const t0 = Date.now();
let made = 0;
for (let d = a.from!; d <= a.to!; d = addDays(d, 1)) {
  const kept = byDate.get(d);
  if (kept) {
    days.push(kept);
    continue;
  }
  const band = bandForDate(d);
  const g = generateFuse(seedFor(d), band);
  if (!g) {
    console.error(`${d} ${band.name}: no board`);
    process.exit(1);
  }
  const { board } = g;
  const random = rng(hashSeed('shuffle:' + d));
  const { pieces } = board;
  for (;;) {
    for (let i = pieces.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pieces[i], pieces[j]] = [pieces[j]!, pieces[i]!];
    }
    const e = edges(board);
    const sol = solve(board, e);
    // The original starting slots must give no sweep. The first sweep can also change the wave count.
    if (sol.sweeps.some((starts) => starts.every((i) => i < board.sparks)) || !meets(board, band, sol, e)) continue;
    const single = [...sol.single].sort((x, y) => x - y);
    const median = (single[single.length >> 1]! + single[(single.length - 1) >> 1]!) / 2;
    const waves = run(board, sol.sweeps[0]!, e).waves.length;
    days.push({ date: d, band: band.name, board, sweeps: sol.sweeps, best: sol.best, median, waves });
    break;
  }
  made++;
  if (d.endsWith('-01')) console.log(`  ${d}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

// Re-check every day from scratch before writing.
const keys = new Set<string>();
const problems: string[] = [];
for (const d of days) {
  const bad = checkBoard(d.board);
  if (bad) problems.push(`${d.date}: ${bad}`);
  const e = edges(d.board);
  const sol = solve(d.board, e);
  if (JSON.stringify(sol.sweeps) !== JSON.stringify(d.sweeps)) problems.push(`${d.date}: sweeps differ`);
  // Kept days were made under older bands; only new days must meet today's bands.
  if (d.date >= keepBefore && !meets(d.board, bandForDate(d.date), sol, e)) problems.push(`${d.date}: band ${d.band} not met`);
  const key = boardKey(d.board);
  if (keys.has(key)) problems.push(`${d.date}: repeated board`);
  keys.add(key);
}
for (const [i, o] of old.entries()) {
  if (o.date >= keepBefore) break;
  if (JSON.stringify(days[i]) !== JSON.stringify(o)) problems.push(`${o.date}: published day #${i + 1} changed`);
}
if (problems.length) {
  console.error(`${problems.length} problems, nothing written:\n` + problems.slice(0, 20).join('\n'));
  process.exit(1);
}
// A run that crosses midnight UTC would have protected one day too few: start again.
if (addDays(new Date().toISOString().slice(0, 10), 1) !== tomorrow) {
  console.error('UTC date changed during the run; nothing written, run again');
  process.exit(1);
}
mkdirSync(dirname(a.out!), { recursive: true });
writeFileSync(a.out!, JSON.stringify({ days }) + '\n');
console.log(`wrote ${days.length} days (${made} new, ${((Date.now() - t0) / 1000).toFixed(0)} s) to ${a.out}`);
