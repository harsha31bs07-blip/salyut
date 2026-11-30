import './index.css';
import './fuse/fuse.css';

import { context, requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { trpc } from './trpc';
import { GAME_NAME, type DayStats } from '../shared/api';

export const Splash = () => {
  const [stats, setStats] = useState<DayStats | null>(null);
  useEffect(() => {
    trpc.stats.get
      .query()
      .then(setStats)
      .catch(() => undefined);
  }, []);
  const done = stats ? stats.players + stats.anon : 0;
  const swept = stats ? stats.hist[1] + stats.hist[2] + stats.hist[3] : 0;
  return (
    <div className="fuse fuse-splash">
      <h1>{GAME_NAME}</h1>
      <p className="fuse-tag">One match. Make it count.</p>
      <button className="fuse-play" onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}>
        Light today's board
      </button>
      <p className="fuse-live">
        {stats && done > 0 ? `${done} played · ${swept} swept${stats.firstSweeper ? ` · first: u/${stats.firstSweeper}` : ''}` : `Hi ${context.username ?? 'there'}. Be the first to sweep it.`}
      </p>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
