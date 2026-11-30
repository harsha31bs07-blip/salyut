import { describe, expect, it } from 'vitest';
import { blastCells, checkBoard, edges, inBlast, run, solve, type Board, type Piece } from './board';

const P = (x: number, y: number, k: Piece['k'], damp?: boolean): Piece => ({ x, y, k, ...(damp ? { damp } : {}) });
const B = (pieces: Piece[], sparks: 1 | 2 = 1): Board => ({ w: 7, h: 9, sparks, pieces });

describe('inBlast', () => {
  it('cracker is 3x3 without its own cell', () => {
    const p = P(3, 3, 'cracker');
    expect(inBlast(p, 4, 4)).toBe(true);
    expect(inBlast(p, 3, 3)).toBe(false);
    expect(inBlast(p, 5, 3)).toBe(false);
  });
  it('star reaches 3 along both axes only', () => {
    const p = P(3, 4, 'star');
    expect(inBlast(p, 6, 4)).toBe(true);
    expect(inBlast(p, 3, 7)).toBe(true);
    expect(inBlast(p, 3, 8)).toBe(false);
    expect(inBlast(p, 4, 5)).toBe(false);
  });
  it('rockets cross the whole line', () => {
    expect(inBlast(P(0, 2, 'row'), 6, 2)).toBe(true);
    expect(inBlast(P(0, 2, 'row'), 6, 3)).toBe(false);
    expect(inBlast(P(2, 0, 'col'), 2, 8)).toBe(true);
    expect(inBlast(P(2, 0, 'col'), 3, 8)).toBe(false);
  });
  it('blastCells matches inBlast', () => {
    const b = B([P(3, 3, 'cracker')]);
    expect(blastCells(b, b.pieces[0]!)).toHaveLength(8);
    expect(blastCells(B([P(0, 0, 'cracker')]), P(0, 0, 'cracker'))).toHaveLength(3);
  });
});

describe('run', () => {
  it('chains in waves', () => {
    const b = B([P(0, 0, 'cracker'), P(1, 1, 'cracker'), P(2, 2, 'cracker'), P(6, 8, 'cracker')]);
    const r = run(b, [0]);
    expect(r.waves).toEqual([[0], [1], [2]]);
    expect(r.count).toBe(3);
  });
  it('a damp piece needs two different blasts', () => {
    const b = B([P(0, 0, 'cracker'), P(2, 0, 'cracker'), P(1, 1, 'cracker', true)]);
    expect(run(b, [0]).count).toBe(1);
    expect(run(b, [0, 1]).count).toBe(3);
    expect(run(b, [2]).count).toBe(3);
  });
  it('a lit damp piece goes off at once', () => {
    const b = B([P(1, 1, 'cracker', true), P(2, 1, 'cracker')]);
    expect(run(b, [0]).count).toBe(2);
  });
  it('ignores bad and duplicate starts', () => {
    const b = B([P(0, 0, 'cracker'), P(1, 0, 'cracker')]);
    expect(run(b, [0, 0, 9, -1]).waves[0]).toEqual([0]);
  });
  it('edges list reach by index', () => {
    expect(edges(B([P(0, 0, 'cracker'), P(1, 0, 'cracker'), P(5, 5, 'cracker')]))).toEqual([[1], [0], []]);
  });
});

describe('solve', () => {
  it('finds single sweepers', () => {
    const b = B([P(0, 0, 'cracker'), P(1, 0, 'cracker'), P(2, 0, 'cracker')]);
    const s = solve(b);
    expect(s.single).toEqual([3, 3, 3]);
    expect(s.sweeps).toEqual([[0], [1], [2]]);
  });
  it('one-way chain has a single winner', () => {
    const b = B([P(0, 0, 'row'), P(3, 0, 'col'), P(3, 5, 'cracker'), P(3, 6, 'cracker')]);
    // row hits col and nothing else; col hits crackers
    const s = solve(b);
    expect(s.sweeps).toEqual([[0]]);
    expect(s.best).toBe(4);
  });
  it('two sparks tries every pair', () => {
    const b = B([P(0, 0, 'cracker'), P(6, 8, 'cracker')], 2);
    const s = solve(b);
    expect(s.sweeps).toEqual([[0, 1]]);
    expect(s.best).toBe(2);
  });
});

describe('checkBoard', () => {
  it('accepts a good board and rejects bad ones', () => {
    expect(checkBoard(B([P(0, 0, 'star'), P(1, 0, 'row')]))).toBeNull();
    expect(checkBoard(B([P(0, 0, 'star'), P(0, 0, 'row')]))).toBe('overlap');
    expect(checkBoard(B([P(7, 0, 'star'), P(0, 0, 'row')]))).toBe('cell');
    expect(checkBoard(B([P(0, 0, 'star')]))).toBe('pieces');
  });
});
