import { describe, expect, it, vi } from 'vitest';
import { DEMO_BOARD } from './fuse/demo';

vi.mock('@devvit/web/client', () => ({ context: { username: 'test-user' }, requestExpandedMode: vi.fn() }));
vi.mock('./trpc', () => ({
  trpc: {
    stats: {
      get: { query: () => Promise.resolve({ players: 2, anon: 0, hist: [0, 1, 0, 0], firstSweeper: null }) },
      mine: { query: () => Promise.resolve({ date: '2026-12-01', board: DEMO_BOARD, matches: [{ starts: [10], count: DEMO_BOARD.pieces.length }], sweptOn: 1, streak: { cur: 1, best: 1 } }) },
      recap: { query: () => Promise.resolve({ date: '2026-11-30', tomorrow: { weekday: 'Tuesday', sparks: 1, pieces: 16, damp: false } }) },
    },
  },
}));
vi.mock('./fuse/stage', () => ({
  Stage: class {
    reduced = false;
    locked = false;
    resize() {}
    reset() {}
    destroy() {}
    play() {}
    showPrint() {}
  },
}));

describe('Splash for a finished player', () => {
  it('a recap for another day advertises nothing', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'));
    document.body.innerHTML = '<div id="root"></div>';
    await import('./splash');
    await vi.advanceTimersByTimeAsync(3000);
    const text = document.body.textContent ?? '';
    expect(text).toContain('2 played · 1 swept');
    expect(text).not.toMatch(/Next board in|Tomorrow/);
    vi.useRealTimers();
  });
});
