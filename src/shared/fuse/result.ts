// Scoring the day from its matches.
import { MATCHES, type PlayedMatch } from '../api';

export interface MatchResult extends PlayedMatch {
  n: number;
  swept: boolean;
}

export interface FuseResult {
  /** 1..3 = match that swept, 0 = none did. */
  swept: number;
  /** Best share of the board cleared by one match, 0..1. */
  best: number;
  rows: string;
}

const bar = (r: MatchResult) => {
  const on = Math.round((r.count / r.n) * 6);
  const cells = r.swept ? '🟨'.repeat(6) : '🟧'.repeat(on) + '⬛'.repeat(6 - on);
  return `${cells} ${r.count}/${r.n}${r.swept ? ' 🎆' : ''}`;
};

export const toResult = (m: PlayedMatch, n: number): MatchResult => ({ ...m, n, swept: m.count === n });

export function summary(all: MatchResult[]): FuseResult | null {
  const last = all.at(-1);
  if (!last || !(last.swept || all.length >= MATCHES)) return null;
  return {
    swept: last.swept ? all.length : 0,
    best: Math.max(...all.map((m) => m.count / m.n)),
    rows: all.map(bar).join('\n'),
  };
}
