import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import pack from '../../server/fusepack.json';
import { run, type Board } from '../../shared/fuse/board';
import type { PlayedMatch } from '../../shared/api';
import { FuseGame } from './FuseGame';
import { Sweepers } from './Stats';

vi.mock('./stage', () => ({ Stage: class { static pieceIcon = () => ''; } }));

const one = pack.days.find((d) => d.board.sparks === 1)!.board as Board;
const two = pack.days.find((d) => d.board.sparks === 2)!.board as Board;
const missOf = (b: Board): PlayedMatch => {
  const starts = b.sparks === 1 ? [b.pieces.findIndex((_, i) => run(b, [i]).count < b.pieces.length)] : [0, 1];
  return { starts, count: run(b, starts).count };
};
const html = (board: Board, played: PlayedMatch[] = [], veteran = false) => {
  document.body.innerHTML = renderToStaticMarkup(<FuseGame board={board} title="t" played={played} veteran={veteran} />);
  return document.body;
};

afterEach(() => localStorage.clear());

describe('FuseGame first render', () => {
  it('opens the piece guide for a new player only', () => {
    expect(html(one).querySelector('details.fuse-guide')!.hasAttribute('open')).toBe(true);
    expect(html(one, [], true).querySelector('details.fuse-guide')!.hasAttribute('open')).toBe(false);
    localStorage.setItem('fuse.finishedOnce', '1');
    expect(html(one).querySelector('details.fuse-guide')!.hasAttribute('open')).toBe(false);
  });

  it('a post reopened after a miss explains the faded pieces again (one spark only)', () => {
    expect(html(one, [missOf(one)]).querySelector('.fuse-msg')!.textContent).toBe('2 matches to go · Faded pieces already lit, so none of them is the sweep.');
    expect(html(two, [missOf(two)]).querySelector('.fuse-msg')!.textContent).not.toContain('Faded');
  });
});

describe('Sweepers', () => {
  it('lists names in order with the match, and counts the rest', () => {
    document.body.innerHTML = renderToStaticMarkup(
      <Sweepers stats={{ sweepers: [{ name: 'a', on: 1, avatar: null }, { name: 'b', on: 3, avatar: null }], sweeperCount: 5 }} />,
    );
    expect(Array.from(document.querySelectorAll('.fuse-sweepers li')).map((li) => li.textContent)).toEqual(['u/amatch 1', 'u/bmatch 3', '+3 more']);
  });

  it('renders nothing before anyone sweeps', () => {
    expect(renderToStaticMarkup(<Sweepers stats={{ sweepers: [], sweeperCount: 0 }} />)).toBe('');
  });
});
