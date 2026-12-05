import { afterEach, describe, expect, it, vi } from 'vitest';
import { run } from '../shared/fuse/index';
import { DEMO_BOARD, DEMO_SCRIPT } from './fuse/demo';

let requestExpandedModeMock: ReturnType<typeof vi.fn>;
const plays: number[][] = [];


vi.mock('@devvit/web/client', () => {
  requestExpandedModeMock = vi.fn();
  return { context: { username: 'test-user' }, requestExpandedMode: requestExpandedModeMock };
});
vi.mock('./trpc', () => ({
  trpc: { stats: { get: { query: () => new Promise(() => undefined) }, mine: { query: () => Promise.resolve(null) } } },
}));
vi.mock('./fuse/stage', () => ({
  Stage: class {
    reduced = false;
    resize() {}
    reset() {}
    destroy() {}
    play(s: number[]) {
      plays.push(s);
    }
  },
}));

afterEach(() => requestExpandedModeMock?.mockReset());

describe('Splash', () => {
  it('opens the game in expanded mode and plays the demo', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="root"></div>';
    await import('./splash');
    await vi.advanceTimersByTimeAsync(2700);
    expect(plays[0]).toEqual(DEMO_SCRIPT[0]);
    const play = Array.from(document.querySelectorAll('button')).find((b) => /light (today|this)/i.test(b.textContent ?? ''));
    expect(play).toBeTruthy();
    play!.click();
    expect(requestExpandedModeMock).toHaveBeenCalledTimes(1);
    expect(requestExpandedModeMock.mock.calls[0]![1]).toBe('game');
    vi.useRealTimers();
  });

  it('demo script is a near miss, then a sweep', () => {
    const n = DEMO_BOARD.pieces.length;
    const [miss, sweep] = DEMO_SCRIPT.map((s) => run(DEMO_BOARD, s));
    expect(miss!.count).toBe(n - 1);
    expect(sweep!.count).toBe(n);
  });
});
