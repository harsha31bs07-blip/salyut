import { describe, expect, it, vi } from 'vitest';
import { DEMO_BOARD } from './fuse/demo';

const plays: number[][] = [];
const prints: number[][] = [];
let mine: unknown = null;
let recap: () => Promise<unknown> = () => new Promise(() => undefined);

vi.mock('@devvit/web/client', () => ({ context: { username: 'test-user' }, requestExpandedMode: vi.fn() }));
vi.mock('./trpc', () => ({
  trpc: { stats: { get: { query: () => new Promise(() => undefined) }, mine: { query: () => Promise.resolve(mine) }, recap: { query: () => recap() } } },
}));
vi.mock('./fuse/stage', () => ({
  Stage: class {
    reduced = false;
    locked = false;
    resize() {}
    reset() {}
    destroy() {}
    play(s: number[]) {
      plays.push(s);
    }
    showPrint(s: number[]) {
      prints.push(s);
    }
  },
}));

describe('Splash for a returning player', () => {
  it('a returning player sees their own print, still, and the next board countdown', async () => {
    recap = () => Promise.resolve({ date: '2026-12-01', tomorrow: { weekday: 'Wednesday', sparks: 1, pieces: 16, damp: false } });
    mine = { date: '2026-12-01', board: DEMO_BOARD, matches: [{ starts: [3], count: 5 }, { starts: [10], count: DEMO_BOARD.pieces.length }], sweptOn: 2, streak: { cur: 4, best: 6 } };
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'));
    document.body.innerHTML = '<div id="root"></div>';
    await import('./splash');
    await vi.advanceTimersByTimeAsync(3000);
    expect(prints.at(-1)).toEqual([10]);
    expect(plays).toEqual([]);
    const text = document.body.textContent ?? '';
    expect(text).toContain('Swept on match 2');
    expect(text).toContain('Streak 4');
    expect(text).toMatch(/Next board in \d+(h \d+)?m/);
    expect(text).toContain('Tomorrow: Wednesday · one spark · 16 pieces');
    expect(Array.from(document.querySelectorAll('button')).some((b) => /today's results/.test(b.textContent ?? ''))).toBe(true);
    vi.useRealTimers();
  });
});
