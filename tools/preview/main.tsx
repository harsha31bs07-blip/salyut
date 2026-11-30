// Local preview of the Fuse game screen with a real pack day (?date=YYYY-MM-DD). Dev only; not part of the Devvit build.
import { createRoot } from 'react-dom/client';
import pack from '../../src/server/fusepack.json';
import { FuseGame } from '../../src/client/fuse/FuseGame';
import type { Board } from '../../src/shared/fuse/index';

const date = new URLSearchParams(location.search).get('date') ?? new Date().toISOString().slice(0, 10);
const day = pack.days.find((d) => d.date === date) ?? pack.days[0]!;
createRoot(document.getElementById('root')!).render(
  <FuseGame
    key={day.date}
    board={day.board as Board}
    title={`Fuse #${pack.days.indexOf(day) + 1}`}
    subtitle={`${day.band} ${day.date}${new URLSearchParams(location.search).has('cheat') ? ' · sweep ' + JSON.stringify(day.sweeps[0]) : ''}`}
    onDone={(r) => console.log('done', r)}
  />,
);
