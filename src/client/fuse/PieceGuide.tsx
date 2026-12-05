import { useMemo, useState } from 'react';
import { inBlast, type Kind } from '../../shared/fuse/board';
import { Stage } from './stage';

const N = 7;
const MID = 3;
const PIECES: { k: Kind; name: string; color: string; text: string }[] = [
  { k: 'cracker', name: 'Cracker', color: 'var(--red)', text: 'Blasts the eight cells around it.' },
  { k: 'star', name: 'Star', color: 'var(--piece-star)', text: 'Four arms, three cells each way.' },
  { k: 'row', name: 'Row rocket', color: 'var(--piece-row)', text: 'Blasts its whole row.' },
  { k: 'col', name: 'Column rocket', color: 'var(--piece-col)', text: 'Blasts its whole column.' },
];

function Reach({ k, color }: { k: Kind; color: string }) {
  const cells = [];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const self = x === MID && y === MID;
      const hit = inBlast({ x: MID, y: MID, k }, x, y);
      cells.push(
        <rect key={`${x}-${y}`} x={x * 6 + 0.5} y={y * 6 + 0.5} width="5" height="5" rx="1"
          fill={self ? color : hit ? color : 'var(--grid)'} fillOpacity={self ? 1 : hit ? 0.4 : 0.45} />,
      );
    }
  return <svg className="fuse-guide-grid" viewBox="0 0 42 42" aria-hidden="true">{cells}</svg>;
}

/** Collapsed "Piece guide": each piece's blast on a 7x7 grid, plus the damp rule. Mirrors board.ts inBlast. */
export function PieceGuide({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open] = useState(defaultOpen);
  const icons = useMemo(() => Object.fromEntries(
    PIECES.map(({ k }) => [k, Stage.pieceIcon(k, 28)]),
  ) as Record<Kind, string>, []);
  return (
    <details className="fuse-guide" open={open}>
      <summary>Piece guide</summary>
      <ul role="list">
        {PIECES.map((p) => (
          <li key={p.k}>
            <img className="fuse-guide-icon" src={icons[p.k]} alt="" />
            <Reach k={p.k} color={p.color} />
            <span><b>{p.name}</b> {p.text}</span>
          </li>
        ))}
        <li>
          <svg className="fuse-guide-grid" viewBox="0 0 42 42" aria-hidden="true">
            <circle cx="21" cy="21" r="15" fill="none" stroke="var(--piece-damp)" strokeWidth="3" />
            <circle cx="21" cy="21" r="9" fill="none" stroke="var(--piece-damp)" strokeWidth="3" />
          </svg>
          <span><b>Damp</b> Two rings: needs blasts from two different pieces. Lighting it directly sets it off.</span>
        </li>
      </ul>
      <p>Hold a piece to preview its blast without using a match.</p>
    </details>
  );
}
