// Dev only: the splash's server calls, faked. ?mine=swept|miss|open shows a returning player.
import pack from '../../src/server/fusepack.json';
import type { DayStats, MyDay } from '../../src/shared/api';
import type { Board } from '../../src/shared/fuse/board';
import { run } from '../../src/shared/fuse/board';

const q = new URLSearchParams(location.search);
const day = pack.days.find((d) => d.date === (q.get('date') ?? '2026-12-01'))!;
const board = day.board as Board;
const n = board.pieces.length;
const miss = [board.pieces.findIndex((_, i) => run(board, [i]).count < n)];
const m = (starts: number[]) => ({ starts, count: run(board, starts).count });
const kind = q.get('mine');
const mine: MyDay | null = !kind ? null : {
  date: day.date, board,
  matches: kind === 'swept' ? [m(miss), m(day.sweeps[0]!)] : kind === 'miss' ? [m(miss), m(miss), m(miss)] : [m(miss)],
  sweptOn: kind === 'swept' ? 2 : kind === 'miss' ? 0 : null,
  streak: kind === 'open' ? null : { cur: 4, best: 6 },
};
const stats: DayStats = { date: day.date, plays: 1840, players: 1210, anon: 95, hist: [412, 288, 351, 254], taps: [], firstSweeper: 'spark_kid' };

export const trpc = {
  stats: { get: { query: async () => stats }, mine: { query: async () => mine } },
};
