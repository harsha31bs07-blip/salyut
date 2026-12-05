// Today's crowd stats under the result: how many finished, and on which match they swept.
import { useState } from 'react';
import type { DayStats } from '../../shared/api';

/** A round snoovatar, or nothing when there is no URL or it fails to load. */
export function Avatar({ src, size = 24 }: { src: string | null | undefined; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return null;
  return <img className="fuse-avatar" src={src} alt="" width={size} height={size} onError={() => setBroken(true)} />;
}

const utcToday = () => new Date().toISOString().slice(0, 10);

export function Stats({ stats, mine }: { stats: DayStats; mine: number | null }) {
  const when = stats.date === utcToday() ? 'today' : 'on this board';
  const total = stats.hist.reduce((a, b) => a + b, 0) || 1;
  const top = Math.max(...stats.hist) || 1;
  const rows = [1, 2, 3, 0] as const;
  return (
    <div className="fuse-stats">
      <p>
        {stats.players} finished {when}{stats.anon > 0 && ` (+${stats.anon} logged out)`}
        {stats.firstSweeper && <> · first sweep by <Avatar src={stats.firstAvatar} size={20} />u/{stats.firstSweeper}</>}
      </p>
      {rows.map((i) => (
        <div key={i} className={mine === i ? 'fuse-hist mine' : 'fuse-hist'}>
          <span>{i ? `match ${i}` : 'no sweep'}{mine === i && <span className="fuse-you">you</span>}</span>
          <i aria-hidden="true" style={{ width: `${Math.max(2, (stats.hist[i] / top) * 100)}%` }} />
          <b>{Math.round((stats.hist[i] / total) * 100)}%</b>
        </div>
      ))}
      <Sweepers stats={stats} label={stats.date === utcToday() ? 'Swept today' : 'Swept this board'} />
    </div>
  );
}

/** Who swept today, in order, with their snoovatars: the subreddit's faces, not just a count. */
export function Sweepers({ stats, label = 'Swept today' }: { stats: Pick<DayStats, 'sweepers' | 'sweeperCount'>; label?: string }) {
  const list = stats.sweepers ?? [];
  if (!list.length) return null;
  const more = (stats.sweeperCount ?? list.length) - list.length;
  return (
    <div className="fuse-sweepers" role="group" aria-label={label}>
      <p>{label}</p>
      <ol role="list">
        {list.map((s, i) => (
          <li key={`${i}-${s.name}`}>
            <Avatar src={s.avatar} size={20} />
            <span>u/{s.name}</span>
            <small>match {s.on}</small>
          </li>
        ))}
        {more > 0 && <li className="more">+{more} more</li>}
      </ol>
    </div>
  );
}

const WEEK_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const STATE_TEXT: Record<string, (v: number | null) => string> = {
  swept: (v) => `swept on match ${v}`,
  nosweep: () => 'no sweep',
  missed: () => 'not played',
  future: () => 'still to come',
  none: () => 'no board',
};

/** Mon..Sun of this week: the match that swept, x for no sweep, a dot for a missed day, blank for days to come
 *  and for days without a board (-1). */
export function WeekCard({ week, date, sweptOn }: { week: (number | null)[]; date: string; sweptOn: number | null }) {
  const today = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const cells = week.map((v, i) => (i === today ? sweptOn : v));
  return (
    <div className="fuse-week" role="group" aria-label="Your week">
      {cells.map((v, i) => {
        const state = v === -1 ? 'none' : i > today ? 'future' : v == null ? 'missed' : v === 0 ? 'nosweep' : 'swept';
        const mark = state === 'swept' ? String(v) : state === 'nosweep' ? '×' : state === 'missed' ? '·' : '';
        return (
          <span key={i} className={`fuse-week-day ${state}${i === today ? ' today' : ''}`} title={`${WEEK_DAYS[i]}: ${STATE_TEXT[state]!(v)}`} aria-label={`${WEEK_DAYS[i]}: ${STATE_TEXT[state]!(v)}`}>
            <small>{WEEK_LABELS[i]}</small>
            <b>{mark}</b>
          </span>
        );
      })}
      {today < 6 && cells[6] !== -1 && <p className="fuse-week-note">Sunday is the big one.</p>}
    </div>
  );
}
