// Canned board for the splash loop. Never a daily board, so the splash spoils nothing.
// Piece 10 is the near miss (13 of 14 over 7 waves), piece 0 sweeps it (14 of 14, 7 waves).

import type { Board, Kind } from '../../shared/fuse/index';

const P: [number, number, Kind][] = [
  [6, 0, 'star'], [6, 3, 'cracker'], [5, 4, 'star'], [6, 2, 'row'], [5, 3, 'star'], [0, 2, 'star'], [2, 3, 'cracker'],
  [6, 4, 'star'], [0, 0, 'star'], [1, 4, 'star'], [6, 6, 'star'], [1, 6, 'cracker'], [2, 6, 'cracker'], [2, 5, 'star'],
];

export const DEMO_BOARD: Board = { w: 7, h: 9, sparks: 1, pieces: P.map(([x, y, k]) => ({ x, y, k })) };

/** Matches the loop plays, in order: a near miss, then the sweep. */
export const DEMO_SCRIPT: number[][] = [[10], [0]];
