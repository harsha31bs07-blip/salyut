import './index.css';

import { TRPCClientError } from '@trpc/client';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { trpc } from './trpc';
import { FuseGame } from './fuse/FuseGame';
import { Avatar, Stats, WeekCard } from './fuse/Stats';
import { GAME_NAME, teaser, type DailyGet, type DayStats, type MatchPlay } from '../shared/api';

const fmtDate = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

const needsDailyRefresh = (error: unknown) =>
  error instanceof TRPCClientError &&
  (error.data?.code === 'BAD_REQUEST' || (error.data?.code === 'CONFLICT' && error.message === 'puzzle changed'));

const utcToday = () => new Date().toISOString().slice(0, 10);

/** Today's UTC date, kept fresh across midnight and when the page comes back into view. */
function useUtcToday(): string {
  const [date, setDate] = useState(utcToday);
  useEffect(() => {
    const check = () => setDate(utcToday());
    const id = window.setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return date;
}

export const App = () => {
  const utcDate = useUtcToday();
  const [day, setDay] = useState<DailyGet | null>(null);
  const [dayRevision, setDayRevision] = useState(0);
  const [error, setError] = useState('');
  const [last, setLast] = useState<MatchPlay | null>(null);
  const [stats, setStats] = useState<DayStats | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [shared, setShared] = useState<'' | 'loading' | 'posting' | 'posted' | 'failed'>('');
  /** Opt-in streak flair: the player's own tap is the consent for this one write. */
  const [flair, setFlair] = useState<'' | 'setting' | 'kept' | 'failed' | { text: string }>('');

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

  const date = day?.date;
  const onMatch = useCallback(async (no: number, { starts }: { starts: number[] }, onSaveFailed: () => void) => {
    const restoreDay = (recorded: DailyGet) => {
      setDay(recorded);
      setDayRevision((revision) => revision + 1);
      setLast(null);
      setStats(null);
      if (recorded.sweptOn != null) void trpc.stats.get.query().then(setStats).catch(console.error);
      return false;
    };

    for (const delay of [0, 500, 1500]) {
      if (delay) await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
      try {
        const saved = await trpc.match.play.mutate({ no, starts, date });
        setLast(saved);
        if (saved.sweptOn != null) void trpc.stats.get.query().then(setStats).catch(console.error);
        return true;
      } catch (e: unknown) {
        if (needsDailyRefresh(e)) {
          try {
            return restoreDay(await trpc.daily.get.query());
          } catch (refreshError) {
            console.error('day not reloaded', refreshError);
            break;
          }
        }
        if (delay === 1500) console.error('match not recorded', e);
      }
    }
    onSaveFailed();
    return false;
  }, [date]);

  if (!day) return (
    <div className="fuse">
      <p className="fuse-msg">{error ? "Couldn't load today's board. Close and reopen the post to try again." : 'Loading…'}</p>
    </div>
  );

  const title = `${GAME_NAME} #${day.number}`;
  const streak = last?.streak ?? day.streak;
  const sweptOn = last?.sweptOn ?? day.sweptOn;
  const commentLabel = day.username ? `Comment my score as u/${day.username}` : 'Comment my score';

  return (
    <FuseGame
      key={`${day.date}:${day.matches.length}:${dayRevision}`}
      board={day.board}
      title={title}
      subtitle={`${fmtDate(day.date)} · ${day.board.sparks === 2 ? 'two sparks' : 'one spark'}`}
      played={day.matches}
      onMatch={onMatch}
      heat={stats?.taps ?? null}
      veteran={day.streak != null}
    >
      {last?.firstSweeper && <p className="fuse-first">First sweep of the day. That was you.</p>}
      {day.signedIn && sweptOn != null && (
        <>
          {preview ? (
            <section className="fuse-card" aria-label="Comment preview">
              <pre>{preview}</pre>
              <div className="fuse-comment-actions">
                <button
                  className="alt"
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
                <button
                  className="alt"
                  disabled={shared === 'posting'}
                  onClick={() => {
                    setPreview(null);
                    setShared('');
                  }}
                >
                  Cancel
                </button>
              </div>
            </section>
          ) : (
            <button
              className="alt"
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
      {streak && (
        <p className="fuse-streak">
          <Avatar src={day.avatar} />
          Streak {streak.cur} · best {streak.best}
        </p>
      )}
      {streak && day.signedIn && sweptOn != null && day.date === utcDate && (
        typeof flair === 'object' ? (
          <p className="fuse-flair">Your flair here is now “{flair.text}”.</p>
        ) : flair === 'kept' ? (
          <p className="fuse-flair">You already have a flair here, so Salyut left it as it is.</p>
        ) : (
          <>
            <button
              className="link"
              disabled={flair === 'setting'}
              onClick={() => {
                setFlair('setting');
                trpc.flair.set
                  .mutate()
                  .then((text) => setFlair(text ? { text } : 'kept'))
                  .catch(() => setFlair('failed'));
              }}
            >
              Show my {streak.cur}-day streak as my flair here
            </button>
            {flair === 'failed' && <p role="status">Couldn't set your flair. Try again.</p>}
          </>
        )
      )}
      {sweptOn != null && day.week && <WeekCard week={day.week} date={day.date} sweptOn={sweptOn} />}
      {stats && <Stats stats={stats} mine={sweptOn} />}
      {sweptOn != null && day.tomorrow && day.date === utcDate && <p className="fuse-teaser">{teaser(day.tomorrow)}</p>}
    </FuseGame>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
