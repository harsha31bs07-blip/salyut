import './index.css';

import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { trpc } from './trpc';
import { FuseGame } from './fuse/FuseGame';
import { summary, toResult, type FuseResult } from './fuse/result';
import type { MatchResult } from './fuse/stage';
import { GAME_NAME, type DailyGet, type DayStats, type MatchPlay } from '../shared/api';

const fmtDate = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function Stats({ stats, mine }: { stats: DayStats; mine: number | null }) {
  const total = stats.hist.reduce((a, b) => a + b, 0) || 1;
  const rows = [1, 2, 3, 0] as const;
  return (
    <div className="fuse-stats">
      <p>
        {stats.players + stats.anon} finished today
        {stats.firstSweeper && <> · first sweep by u/{stats.firstSweeper}</>}
      </p>
      {rows.map((i) => (
        <div key={i} className={`fuse-hist${mine === i ? ' mine' : ''}`}>
          <span>{i ? `match ${i}` : 'no sweep'}</span>
          <i style={{ width: `${Math.max(2, (stats.hist[i] / total) * 100)}%` }} />
          <b>{Math.round((stats.hist[i] / total) * 100)}%</b>
        </div>
      ))}
    </div>
  );
}

export const App = () => {
  const [day, setDay] = useState<DailyGet | null>(null);
  const [error, setError] = useState('');
  const [last, setLast] = useState<MatchPlay | null>(null);
  const [stats, setStats] = useState<DayStats | null>(null);
  const [result, setResult] = useState<FuseResult | null>(null);
  const [shared, setShared] = useState<'' | 'posting' | 'posted' | 'failed'>('');

  useEffect(() => {
    trpc.daily.get
      .query()
      .then((d) => {
        setDay(d);
        if (d.sweptOn != null) void trpc.stats.get.query().then(setStats);
      })
      .catch((e: unknown) => setError(String(e)));
  }, []);

  const onMatch = useCallback((no: number, r: MatchResult) => {
    trpc.match.play
      .mutate({ no, starts: r.starts })
      .then((p) => {
        setLast(p);
        if (p.sweptOn != null) void trpc.stats.get.query().then(setStats);
      })
      .catch((e: unknown) => console.error('match not recorded', e));
  }, []);

  if (error) return <p className="fuse-msg">Could not load today's board. {error}</p>;
  if (!day) return <p className="fuse-msg">Loading…</p>;

  const title = `${GAME_NAME} #${day.number}`;
  const streak = last?.streak ?? day.streak;
  const sweptOn = last?.sweptOn ?? day.sweptOn;
  const final = result ?? summary(day.matches.map((m) => toResult(m, day.board.pieces.length)));
  const share = (r: FuseResult) =>
    `${title} · ${r.swept ? `swept on match ${r.swept}` : `${Math.round(r.best * 100)}% best`}\n\n${r.rows.split('\n').join('  \n')}`;

  return (
    <FuseGame
      board={day.board}
      title={title}
      subtitle={`${fmtDate(day.date)} · ${day.board.sparks === 2 ? 'two sparks' : 'one spark'}`}
      played={day.matches}
      onMatch={onMatch}
      onDone={setResult}
    >
      {last?.firstSweeper && <p className="fuse-first">First sweep of the day. That was you.</p>}
      {streak && (
        <p className="fuse-streak">
          Streak {streak.cur} · best {streak.best}
        </p>
      )}
      {stats && <Stats stats={stats} mine={sweptOn} />}
      {day.username && final && (
        <button
          disabled={shared === 'posting' || shared === 'posted'}
          onClick={() => {
            setShared('posting');
            trpc.comment.share
              .mutate({ text: share(final) })
              .then(() => setShared('posted'))
              .catch(() => setShared('failed'));
          }}
        >
          {shared === 'posted' ? 'Posted to comments' : shared === 'failed' ? 'Try posting again' : 'Post result as a comment'}
        </button>
      )}
    </FuseGame>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
