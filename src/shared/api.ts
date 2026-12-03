// Request/response shapes shared by the Fuse server and client. No server imports here.
import type { Board } from './fuse/board';

export const GAME_NAME = 'Salyut';
export const MATCHES = 3;

export interface PlayedMatch {
  starts: number[];
  count: number;
}

export interface Streak {
  cur: number;
  best: number;
}

export interface DailyGet {
  date: string;
  number: number;
  band: string;
  board: Board;
  signedIn: boolean;
  username: string | null;
  /** The caller's matches so far today (empty when logged out). */
  matches: PlayedMatch[];
  /** Set once the day is over for the caller: match that swept (1..3), or 0. */
  sweptOn: number | null;
  streak: Streak | null;
}

/** What the splash shows a returning player: their own day, read without counting a play. */
export interface MyDay {
  date: string;
  board: Board;
  matches: PlayedMatch[];
  /** Match that swept (1..3), 0 for no sweep, null while the day is still open. */
  sweptOn: number | null;
  streak: Streak | null;
}

export interface MatchPlay {
  count: number;
  n: number;
  swept: boolean;
  /** Set when this match ended the caller's day. */
  sweptOn: number | null;
  /** This match was the first sweep of the day on the whole subreddit. */
  firstSweeper: boolean;
  streak: Streak | null;
}

export interface DayStats {
  date: string;
  plays: number;
  /** Logged-in players who finished the day. */
  players: number;
  /** Logged-out finishes. */
  anon: number;
  /** Index = match that swept (1..3), 0 = no sweep. */
  hist: [number, number, number, number];
  /** Per piece: how many players lit it on their first match. */
  taps: number[];
  firstSweeper: string | null;
}
