import './index.css';
import './fuse/fuse.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { trpc } from './trpc';
import { GAME_NAME, type DayStats } from '../shared/api';
import { Stage } from './fuse/stage';
import { DEMO_BOARD, DEMO_SCRIPT } from './fuse/demo';

/** Pauses in the loop (ms). The feed mostly shows the full board at rest (a still that reads at a glance);
 *  a cascade plays now and then, and the swept board is held only briefly. */
const FIRST = 2600;
const AFTER_FIZZLE = 4200;
const AFTER_SWEEP = 1400;

/** Silent canned cascade: audio and haptics stay locked because nothing here unlocks them. */
function useDemo(box: RefObject<HTMLDivElement | null>, canvas: RefObject<HTMLCanvasElement | null>) {
  // `box` is the flex slot the board may fill; the title, button and live line keep their own height.
  useEffect(() => {
    const el = canvas.current!;
    let step = 0;
    let timer = 0;
    const next = (ms: number) => {
      clearTimeout(timer);
      timer = window.setTimeout(function go() {
        if (document.hidden) {
          timer = window.setTimeout(go, 500);
          return;
        }
        s.play(DEMO_SCRIPT[step++ % DEMO_SCRIPT.length]!);
      }, ms);
    };
    const s = new Stage(el, DEMO_BOARD, {
      onArmed: () => undefined,
      onResult: (r) => {
        if (!r.swept) return; // the rewind follows; onReady picks up
        timer = window.setTimeout(() => {
          s.reset();
          next(AFTER_FIZZLE);
        }, AFTER_SWEEP);
      },
      onReady: () => next(AFTER_FIZZLE),
    });
    const fit = () => {
      const b = box.current!;
      const byH = ((b.clientHeight - 4) / DEMO_BOARD.h) * DEMO_BOARD.w;
      s.resize(Math.max(70, Math.min(b.clientWidth, 260, byH)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    if (!s.reduced) next(FIRST);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
      s.destroy();
    };
  }, [box, canvas]);
}

export const Splash = () => {
  const [stats, setStats] = useState<DayStats | null>(null);
  const slot = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useDemo(slot, canvas);
  useEffect(() => {
    trpc.stats.get
      .query()
      .then(setStats)
      .catch(() => undefined);
  }, []);
  const done = stats ? stats.players + stats.anon : 0;
  const swept = stats ? stats.hist[1] + stats.hist[2] + stats.hist[3] : 0;
  const open = (e: MouseEvent) => requestExpandedMode(e.nativeEvent, 'game');
  return (
    <div className="fuse fuse-splash">
      <h1>{GAME_NAME}</h1>
      <p className="fuse-tag">One match. Make it count.</p>
      <p className="fuse-rule">Light one piece. Clear the board.</p>
      <div className="fuse-demo" ref={slot} onClick={open} aria-hidden="true">
        <canvas ref={canvas} className="fuse-canvas" />
      </div>
      <button className="fuse-play" onClick={open}>
        Light today's board
      </button>
      <p className="fuse-live">
        {stats && done > 0 ? `${done} played · ${swept} swept${stats.firstSweeper ? ` · first: u/${stats.firstSweeper}` : ''}` : 'New board today. Be the first to sweep it.'}
      </p>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
