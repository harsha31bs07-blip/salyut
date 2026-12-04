import { describe, expect, it, vi } from 'vitest';
import { DEMO_BOARD } from './fuse/demo';

const plays: number[][] = [];
const prints: number[][] = [];
let mine: unknown = null;

vi.mock('@devvit/web/client', () => ({ context: { username: 'test-user' }, requestExpandedMode: vi.fn() }));
vi.mock('./trpc', () => ({
  trpc: { stats: { get: { query: () => new Promise(() => undefined) }, mine: { query: () => Promise.resolve(mine) } } },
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

describe("Splash on an older day's post", () => {
  it("an older day's post shows its results without a countdown or 'today'", async () => {
    mine = { date: '2026-12-01', board: DEMO_BOARD, matches: [{ starts: [10], count: DEMO_BOARD.pieces.length }], sweptOn: 1, streak: { cur: 1, best: 1 } };
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T15:00:00Z'));
    document.body.innerHTML = '<div id="root"></div>';
    await import('./splash');
    await vi.advanceTimersByTimeAsync(3000);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/Next board in/);
    expect(text).toContain('See the results');
    expect(text).not.toContain("today's");
    vi.useRealTimers();
  });
});
