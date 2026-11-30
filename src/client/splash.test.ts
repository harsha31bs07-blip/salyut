import { afterEach, describe, expect, it, vi } from 'vitest';

let requestExpandedModeMock: ReturnType<typeof vi.fn>;

vi.mock('@devvit/web/client', () => {
  requestExpandedModeMock = vi.fn();
  return { context: { username: 'test-user' }, requestExpandedMode: requestExpandedModeMock };
});
vi.mock('./trpc', () => ({ trpc: { stats: { get: { query: () => new Promise(() => undefined) } } } }));

afterEach(() => requestExpandedModeMock?.mockReset());

describe('Splash', () => {
  it('opens the game in expanded mode', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    await import('./splash');
    await new Promise((r) => setTimeout(r, 0));
    const play = Array.from(document.querySelectorAll('button')).find((b) => /light today/i.test(b.textContent ?? ''));
    expect(play).toBeTruthy();
    play!.click();
    expect(requestExpandedModeMock).toHaveBeenCalledTimes(1);
    expect(requestExpandedModeMock.mock.calls[0]![1]).toBe('game');
  });
});
