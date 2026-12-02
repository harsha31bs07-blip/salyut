// Local preview of the Fuse game screen with a real pack day (?date=YYYY-MM-DD). Dev only; not part of the Devvit build.
// ?result adds fake crowd stats and first-tap heat so the result screen can be judged.
import { createRoot } from 'react-dom/client';
import pack from '../../src/server/fusepack.json';
import { FuseGame } from '../../src/client/fuse/FuseGame';
import { Stats } from '../../src/client/fuse/Stats';
import type { Board } from '../../src/shared/fuse/index';

const q = new URLSearchParams(location.search);
const date = q.get('date') ?? new Date().toISOString().slice(0, 10);
const day = pack.days.find((d) => d.date === date) ?? pack.days[0]!;
const crowd = q.has('result');
// Deterministic fake heat: a few hot pieces, a long cold tail.
const heat = day.board.pieces.map((_, i) => ((i * 7919) % 23 === 0 ? 40 : (i * 104729) % 9 === 0 ? 9 : (i % 5 === 0 ? 2 : 0)));
createRoot(document.getElementById('root')!).render(
  <FuseGame
    key={day.date}
    board={day.board as Board}
    title={`Salyut #${pack.days.indexOf(day) + 1}`}
    subtitle={`${day.band} ${day.date}${q.has('cheat') ? ' · sweep ' + JSON.stringify(day.sweeps[0]) : ''}`}
    onDone={(r) => console.log('done', r)}
    heat={crowd ? heat : null}
  >
    {crowd && (
      <>
        <p className="fuse-first">First sweep of the day. That was you.</p>
        <p className="fuse-streak">Streak 4 · best 6</p>
        <Stats
          stats={{ date: day.date, plays: 1840, players: 1210, anon: 95, hist: [412, 288, 351, 254], taps: heat, firstSweeper: 'spark_kid' }}
          mine={1}
        />
        <button>Post result as a comment</button>
      </>
    )}
  </FuseGame>,
);
