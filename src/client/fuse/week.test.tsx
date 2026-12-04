import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WeekCard } from './Stats';

const render = (week: (number | null)[], date: string, sweptOn: number | null) => {
  document.body.innerHTML = renderToStaticMarkup(<WeekCard week={week} date={date} sweptOn={sweptOn} />);
  return Array.from(document.querySelectorAll('.fuse-week-day')).map((c) => [c.className.replace('fuse-week-day ', ''), c.querySelector('b')!.textContent]);
};

describe('WeekCard', () => {
  it('marks each day, and a day without a board stays blank even after today', () => {
    // Thu Dec 3 2026, no sweep today; Sat and Sun have no board.
    expect(render([-1, 1, null, 0, null, -1, -1], '2026-12-03', 0)).toEqual([
      ['none', ''],
      ['swept', '1'],
      ['missed', '·'],
      ['nosweep today', '×'],
      ['future', ''],
      ['none', ''],
      ['none', ''],
    ]);
    expect(document.body.textContent).not.toContain('Sunday is the big one');
  });

  it('uses the live result for today and promises Sunday when it has a board', () => {
    expect(render([1, null, null, null, null, null, null], '2026-12-01', 2)[1]).toEqual(['swept today', '2']);
    expect(document.body.textContent).toContain('Sunday is the big one');
  });
});
