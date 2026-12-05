import './index.css';
import './fuse/fuse.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { trpc } from './trpc';
import { GAME_NAME, MATCHES, teaser, type DayStats, type MyDay, type Recap } from '../shared/api';
import { Stage } from './fuse/stage';
import { DEMO_BOARD, DEMO_SCRIPT } from './fuse/demo';
import { Avatar } from './fuse/Stats';

/** Pauses in the loop (ms). The feed mostly shows the full board at rest (a still that reads at a glance);
 *  a cascade plays now and then, and the swept board is held only briefly. */
const FIRST = 2600;
const AFTER_FIZZLE = 4200;
const AFTER_SWEEP = 1400;

/** Silent canned cascade: audio and haptics stay locked because nothing here unlocks them. */
function useDemo(box: RefObject<HTMLDivElement | null>, canvas: RefObject<HTMLCanvasElement | null>, mine: MyDay | null) {
  // `box` is the flex slot the board may fill; the title, button and live line keep their own height.
  useEffect(() => {
    const el = canvas.current!;
    const board = mine ? mine.board : DEMO_BOARD;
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
    const s = new Stage(el, board, {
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
      const byH = ((b.clientHeight - 2) / (board.h + 0.24)) * (board.w + 0.24); // 0.24 = both MARGINs in stage.ts
      s.resize(Math.max(70, Math.min(b.clientWidth - 2, 260, byH)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    // a returning player sees their own print of today's board, still; everyone else the demo
    const last = mine?.matches.at(-1);
    if (last) {
      s.locked = true;
      s.showPrint(last.starts);
    } else if (!s.reduced) next(FIRST);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
      s.destroy();
    };
  }, [box, canvas, mine]);
}

/** Time to the next daily board (posted at 00:00 UTC), as "5h 12m". */
function useNextBoard(): string {
  const left = () => {
    const now = new Date();
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const m = Math.max(1, Math.ceil((next - now.getTime()) / 60000));
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  };
  const [text, setText] = useState(left);
  useEffect(() => {
    const id = window.setInterval(() => setText(left()), 30000);
    return () => clearInterval(id);
  }, []);
  return text;
}

export const Splash = () => {
  const [stats, setStats] = useState<DayStats | null>(null);
  const [mine, setMine] = useState<MyDay | null>(null);
  const [recap, setRecap] = useState<Recap | null>(null);
  const slot = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const nextBoard = useNextBoard();
  useDemo(slot, canvas, mine);
  useEffect(() => {
    trpc.stats.get
      .query({ roster: false })
      .then(setStats)
      .catch(() => undefined);
    trpc.stats.mine
      .query()
      .then(setMine)
      .catch(() => undefined);
    Promise.resolve()
      .then(() => trpc.stats.recap.query())
      .then(setRecap)
      .catch(() => undefined);
  }, []);
  // Signed-in finishers, the same base as the swept count (logged-out players are never in it).
  const done = stats ? stats.players : 0;
  const swept = stats ? stats.hist[1] + stats.hist[2] + stats.hist[3] : 0;
  const open = (e: MouseEvent) => requestExpandedMode(e.nativeEvent, 'game');
  const n = mine?.board.pieces.length ?? 1;
  const best = mine ? Math.max(...mine.matches.map((m) => m.count)) : 0;
  const finished = mine?.sweptOn != null;
  /** An older day's post: no countdown, no "today". */
  const past = mine != null && mine.date !== new Date().toISOString().slice(0, 10);
  const live = stats && done > 0 ? `${done} played · ${swept} swept` : '';
  const { yesterday, streak } = recap ?? {};
  /** Countdown and teaser only when a recap for this post's day confirms a next board. */
  const countdown = finished && !past && recap?.date === mine?.date && recap?.tomorrow != null;
  const yesterdayLine = yesterday && (
    <p className="fuse-live">
      {recap?.date === new Date().toISOString().slice(0, 10) ? 'Yesterday' : 'Board'} #{yesterday.number}: {yesterday.players} played · {yesterday.sweptPct}% swept
      {yesterday.firstSweeper && <> · first: <Avatar src={yesterday.firstAvatar} size={18} />u/{yesterday.firstSweeper}</>}
    </p>
  );
  if (mine)
    return (
      <div className="fuse fuse-splash">
        <h1>{GAME_NAME}</h1>
        <p className="fuse-tag">
          {mine.sweptOn ? `Swept on match ${mine.sweptOn}` : finished ? `No sweep · best ${best}/${n}` : `Match ${mine.matches.length} lit ${mine.matches.at(-1)!.count}/${n}`}
        </p>
        <p className="fuse-rule">
          {finished ? (mine.streak ? `Streak ${mine.streak.cur} · best ${mine.streak.best}` : past ? 'Your print of this board' : "Your print of today's board") : `${MATCHES - mine.matches.length} ${MATCHES - mine.matches.length === 1 ? 'match' : 'matches'} left${mine.board.sparks === 2 ? ' · pick two pieces' : ''}`}
        </p>
        <div className="fuse-demo" ref={slot} onClick={open} aria-hidden="true">
          <canvas ref={canvas} className="fuse-canvas" />
        </div>
        <button className="fuse-play" onClick={open}>
          {finished ? (past ? 'See the results' : "See today's results") : `Light match ${mine.matches.length + 1}`}
        </button>
        <p className="fuse-live">
          {countdown ? `Next board in ${nextBoard}` : finished ? live || 'Played' : live || 'Your board is waiting.'}
          {countdown && live && <> · {live}</>}
        </p>
        {countdown && <p className="fuse-live fuse-teaser">{teaser(recap!.tomorrow!)}</p>}
        {finished && yesterdayLine}
      </div>
    );
  /** A newcomer on an older day's post (e.g. a judge on the demo post): no "today". */
  const oldBoard = stats != null && stats.date !== new Date().toISOString().slice(0, 10);
  return (
    <div className="fuse fuse-splash">
      <h1>{GAME_NAME}</h1>
      <p className="fuse-tag fuse-tagline">{!stats ? 'Three matches. Make them count.' : stats.sparks === 2 ? `Two sparks${oldBoard ? '' : ' today'}. Make them count.` : 'One spark. Make it count.'}</p>
      <p className="fuse-rule">
        {streak && recap?.date === new Date().toISOString().slice(0, 10)
          ? `Streak ${streak.cur} · finish today to keep it`
          : !stats
            ? 'One chain. Clear the board.'
            : stats.sparks === 2
              ? `Pick two pieces to light together. Clear all ${stats.pieces}.`
              : 'Light one piece. Clear the board.'}
      </p>
      <div className="fuse-demo" ref={slot} onClick={open} aria-hidden="true">
        <canvas ref={canvas} className="fuse-canvas" />
      </div>
      <button className="fuse-play" onClick={open}>
        {stats && !oldBoard ? "Light today's board" : 'Light this board'}
      </button>
      <p className="fuse-live">
        {stats && done > 0 ? (
          <>
            {done} played · {swept} swept
            {stats.firstSweeper && <> · first: <Avatar src={stats.firstAvatar} size={18} />u/{stats.firstSweeper}</>}
          </>
        ) : !stats ? '\u00a0' : oldBoard ? 'Be the first to sweep it.' : 'New board today. Be the first to sweep it.'}
      </p>
      {yesterdayLine}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
