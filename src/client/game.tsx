import './index.css';

import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { trpc } from './trpc';
import { FuseGame } from './fuse/FuseGame';
import { Stats } from './fuse/Stats';
import type { MatchResult } from './fuse/stage';
import { GAME_NAME, type DailyGet, type DayStats, type MatchPlay } from '../shared/api';

const fmtDate = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export const App = () => {
  const [day, setDay] = useState<DailyGet | null>(null);
  const [error, setError] = useState('');
  const [last, setLast] = useState<MatchPlay | null>(null);
  const [stats, setStats] = useState<DayStats | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [shared, setShared] = useState<'' | 'loading' | 'posting' | 'posted' | 'failed'>('');

  useEffect(() => {
    trpc.daily.get
      .query()
      .then((d) => {
        setDay(d);
        if (d.sweptOn != null) void trpc.stats.get.query().then(setStats);
      })
      .catch((e: unknown) => {
        console.error('day not loaded', e);
        setError('load');
      });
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

  if (error) return <p className="fuse-msg">Couldn't load today's board. Close and reopen the post to try again.</p>;
  if (!day) return <p className="fuse-msg">Loading…</p>;

  const title = `${GAME_NAME} #${day.number}`;
  const streak = last?.streak ?? day.streak;
  const sweptOn = last?.sweptOn ?? day.sweptOn;
  const commentLabel = day.username ? `Comment my score as u/${day.username}` : 'Comment my score';

  return (
    <FuseGame
      board={day.board}
      title={title}
      subtitle={`${fmtDate(day.date)} · ${day.board.sparks === 2 ? 'two sparks' : 'one spark'}`}
      played={day.matches}
      onMatch={onMatch}
      heat={stats?.taps ?? null}
    >
      {last?.firstSweeper && <p className="fuse-first">First sweep of the day. That was you.</p>}
      {streak && (
        <p className="fuse-streak">
          Streak {streak.cur} · best {streak.best}
        </p>
      )}
      {stats && <Stats stats={stats} mine={sweptOn} />}
      {day.signedIn && sweptOn != null && (
        <>
          {preview ? (
            <section aria-label="Comment preview">
              <pre>{preview}</pre>
              <button
                disabled={shared === 'posting'}
                onClick={() => {
                  setShared('posting');
                  trpc.comment.share
                    .mutate()
                    .then(() => {
                      setPreview(null);
                      setShared('posted');
                    })
                    .catch(() => setShared('failed'));
                }}
              >
                {shared === 'posting' ? 'Posting…' : 'Post comment'}
              </button>
              <button className="alt" disabled={shared === 'posting'} onClick={() => {
                setPreview(null);
                setShared('');
              }}>
                Cancel
              </button>
            </section>
          ) : (
            <button
              disabled={shared === 'loading' || shared === 'posted'}
              onClick={() => {
                setShared('loading');
                trpc.comment.preview
                  .query()
                  .then((text) => {
                    setPreview(text);
                    setShared('');
                  })
                  .catch(() => setShared('failed'));
              }}
            >
              {shared === 'posted' ? 'Commented ✓' : commentLabel}
            </button>
          )}
          {shared === 'failed' && <p role="status">Couldn't {preview ? 'post your comment' : 'load your score'}. Try again.</p>}
        </>
      )}
    </FuseGame>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
