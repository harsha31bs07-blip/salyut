// Today's crowd stats under the result: how many finished, and on which match they swept.
import { useState } from 'react';
import type { DayStats } from '../../shared/api';

/** A round snoovatar, or nothing when there is no URL or it fails to load. */
export function Avatar({ src, size = 24 }: { src: string | null | undefined; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return null;
  return <img className="fuse-avatar" src={src} alt="" width={size} height={size} onError={() => setBroken(true)} />;
}

export function Stats({ stats, mine }: { stats: DayStats; mine: number | null }) {
  const total = stats.hist.reduce((a, b) => a + b, 0) || 1;
  const top = Math.max(...stats.hist) || 1;
  const rows = [1, 2, 3, 0] as const;
  return (
    <div className="fuse-stats">
      <p>
        {stats.players + stats.anon} finished today
        {stats.firstSweeper && <> · first sweep by <Avatar src={stats.firstAvatar} size={20} />u/{stats.firstSweeper}</>}
      </p>
      {rows.map((i) => (
        <div key={i} className={mine === i ? 'fuse-hist mine' : 'fuse-hist'}>
          <span>{i ? `match ${i}` : 'no sweep'}{mine === i && <span className="fuse-you">you</span>}</span>
          <i aria-hidden="true" style={{ width: `${Math.max(2, (stats.hist[i] / top) * 100)}%` }} />
          <b>{Math.round((stats.hist[i] / total) * 100)}%</b>
        </div>
      ))}
    </div>
  );
}

const WEEK_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Mon..Sun of this week: the match that swept, x for no sweep, a dot for a missed day, blank for days to come
 *  and for days without a board (-1). */
export function WeekCard({ week, date, sweptOn }: { week: (number | null)[]; date: string; sweptOn: number | null }) {
  const today = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const cells = week.map((v, i) => (i === today ? sweptOn : v));
  return (
    <div className="fuse-week" aria-label="Your week">
      {cells.map((v, i) => {
        const state = v === -1 ? 'none' : i > today ? 'future' : v == null ? 'missed' : v === 0 ? 'nosweep' : 'swept';
        const mark = state === 'swept' ? String(v) : state === 'nosweep' ? '×' : state === 'missed' ? '·' : '';
        return (
          <span key={i} className={`fuse-week-day ${state}${i === today ? ' today' : ''}`} title={state}>
            <small>{WEEK_LABELS[i]}</small>
            <b>{mark}</b>
          </span>
        );
      })}
      {today < 6 && cells[6] !== -1 && <p className="fuse-week-note">Sunday is the big one.</p>}
    </div>
  );
}
