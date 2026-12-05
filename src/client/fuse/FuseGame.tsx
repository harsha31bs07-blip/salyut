// Fuse game screen: React chrome around the canvas Stage.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { run, solve, type Board } from '../../shared/fuse/index';
import { MATCHES, type PlayedMatch } from '../../shared/api';
import { summary, toResult, type FuseResult } from './result';
import { isMuted, setMuted, unlockAudio } from './audio';
import { unlockHaptics } from './haptics';
import { getPrefs, isNewPlayer, markFinished, setPref, type Prefs } from './prefs';
import { Stage, type MatchResult } from './stage';
import { PieceGuide } from './PieceGuide';
import './fuse.css';

export interface FuseGameProps {
  board: Board;
  title: string;
  subtitle?: string;
  /** Matches already on record (reopened post). */
  played?: PlayedMatch[];
  /** Each scored match, as soon as it is known (1-based). */
  onMatch?(no: number, r: Pick<MatchResult, 'starts'>, onSaveFailed: () => void): Promise<boolean>;
  onDone?(r: FuseResult, matches: MatchResult[]): void;
  /** First-tap counts per piece; when given, the result offers a heatmap toggle. */
  heat?: number[] | null;
  /** Extra content under the result (stats, share). */
  children?: ReactNode;
  /** The player has finished a day before (server history), so the piece guide starts closed. */
  veteran?: boolean;
}

const RULED_TIP = 'Faded pieces already lit, so none of them is the sweep.';
const toGo = (left: number) => (left === 1 ? 'last match' : `${left} matches to go`);

export function FuseGame({ board, title, subtitle, played, onMatch, onDone, heat, children, veteran }: FuseGameProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const [matches, setMatches] = useState<MatchResult[]>(() => (played ?? []).map((m) => toResult(m, board.pieces.length)));
  const [practice, setPractice] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [armed, setArmed] = useState(0);
  // Reopened mid-day after a miss: say again what the faded pieces mean.
  const [msg, setMsg] = useState(() =>
    board.sparks === 1 && matches.length && !summary(matches) ? `${toGo(MATCHES - matches.length)} · ${RULED_TIP}` : '',
  );
  const [muted, setMute] = useState(isMuted());
  const [done, setDone] = useState<FuseResult | null>(() => summary(matches));
  const [copyStatus, setCopyStatus] = useState<'' | 'copying' | 'copied' | 'failed'>('');
  const [showHeat, setShowHeat] = useState(false);
  /** "Show me a sweep": idle, waiting for the board to settle, playing, or done. */
  const [replay, setReplay] = useState<'' | 'queued' | 'playing' | 'shown'>('');
  const replayRef = useRef<number[] | null>(null);
  const resultRef = useRef<HTMLElement>(null);
  /** The delayed scroll to the result; cancelled when the player picks replay or practice first. */
  const resultTimer = useRef(0);
  /** The heatmap the stage should show; reapplied after a rewind's reset() cleared it. */
  const heatShown = useRef<number[] | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(getPrefs);
  const [opts, setOpts] = useState(false);
  // Idempotent, so StrictMode's double call is harmless: a day finished before (any device) counts as seen.
  const [newPlayer, setNewPlayer] = useState(() => (summary(matches) || veteran ? (markFinished(), false) : isNewPlayer()));
  const state = useRef({ matches, practice });
  const pending = useRef<Promise<boolean> | null>(null);

  /** Brings the score and share actions up when they sit below the fold (phones). */
  const scrollToResult = () => {
    const el = resultRef.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight - 80)
      el.scrollIntoView({ block: 'start', behavior: getPrefs().motion ? 'auto' : 'smooth' });
  };

  const onFire = useCallback((starts: number[]) => {
    const s = stage.current;
    if (!s || state.current.practice || pending.current) return;
    // Keep one scored match in flight until both the cascade and the save finish.
    s.locked = true;
    pending.current = onMatch?.(state.current.matches.length + 1, { starts }, () => {
      if (stage.current === s) setSaveFailed(true);
    }) ?? Promise.resolve(true);
  }, [onMatch]);

  const onResult = useCallback(
    (r: MatchResult) => {
      if (replayRef.current) {
        replayRef.current = null;
        window.setTimeout(() => setReplay('shown'), 700); // after the SWEPT stamp lands
        return;
      }
      if (state.current.practice) {
        setMsg(r.swept ? 'Swept. Nice find.' : `${r.n - r.count} still standing. Try another piece.`);
        return;
      }
      const s = stage.current;
      void pending.current?.then((saved) => {
        if (!saved || !s || stage.current !== s) return;
        pending.current = null;
        const all = [...state.current.matches, r];
        state.current.matches = all;
        setMatches(all);
        const res = summary(all);
        s.locked = res !== null;
        if (res) {
          markFinished();
          setNewPlayer(false);
          setDone(res);
          // After the stamp lands, bring the score and share actions up if they sit below the fold (phones).
          resultTimer.current = window.setTimeout(scrollToResult, 1400);
          onDone?.(res, all);
        } else
          setMsg(
            `${r.n - r.count} still standing · ${toGo(MATCHES - all.length)}` + (board.sparks === 1 ? `. ${RULED_TIP}` : ''),
          );
      });
    },
    [onDone, board],
  );

  useEffect(() => {
    const s = new Stage(canvas.current!, board, {
      onArmed: (a) => setArmed(a.length),
      onFire,
      onResult,
      onReady: () => {
        // a replay tapped while the last miss was still rewinding starts now
        const st = stage.current;
        if (replayRef.current && st && !st.busy) {
          st.reset();
          st.play(replayRef.current);
          setReplay('playing');
        } else if (st && heatShown.current) st.showHeat(heatShown.current); // toggled on while the last miss rewound
      },
    });
    s.stampText = 'SWEPT';
    s.locked = !state.current.practice && summary(state.current.matches) !== null;
    stage.current = s;
    const fit = () => {
      const frame = box.current!;
      const padding = parseFloat(getComputedStyle(frame).paddingLeft);
      s.resize(Math.min(frame.clientWidth - 2 * padding - 2, 398));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    return () => {
      ro.disconnect();
      s.destroy();
      stage.current = null;
      pending.current = null;
    };
  }, [board, onFire, onResult]);

  useEffect(() => {
    if (!stage.current) return;
    stage.current.reduced = prefs.motion;
    stage.current.noFlash = prefs.flash;
  }, [prefs, board]);
  const toggle = (k: keyof Prefs) => {
    setPref(k, !prefs[k]);
    setPrefs({ ...prefs, [k]: !prefs[k] });
  };

  // One spark: a failed chain that lit the winner would have swept, so every piece it lit is ruled out.
  useEffect(() => {
    stage.current?.setRuledOut(
      board.sparks === 1 && !done ? matches.filter((m) => !m.swept).flatMap((m) => run(board, m.starts).waves.flat()) : [],
    );
  }, [board, matches, done, onFire, onResult]);

  useEffect(() => {
    heatShown.current = showHeat && done && !practice ? (heat ?? null) : null;
    stage.current?.showHeat(heatShown.current);
  }, [showHeat, heat, done, practice]);
  // Reopened after finishing ("See the results"): open at the score, not on the locked board.
  useEffect(() => {
    if (summary(state.current.matches)) resultTimer.current = window.setTimeout(scrollToResult, 300);
    return () => clearTimeout(resultTimer.current);
  }, []);

  const used = matches.length;
  const left = MATCHES - used;
  const hint = done
    ? ''
    : board.sparks === 2
      ? armed === 1
        ? 'Now pick the second piece.'
        : 'Pick two pieces to light together. Hold one to see its blast.'
      : 'Tap a piece to light it. Hold to see its blast.';

  const share = done
    ? `${title} · ${done.swept ? `swept on match ${done.swept}` : `${Math.round(done.best * 100)}% best`}\n${done.rows}`
    : '';
  const copyResult = async () => {
    setCopyStatus('copying');
    try {
      await navigator.clipboard.writeText(share);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  };

  return (
    <div className="fuse" ref={box} onPointerDown={() => {
        unlockAudio();
        unlockHaptics();
      }}>
      <header className="fuse-head">
        <div>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="fuse-controls">
          {practice ? <span className="fuse-pips">practice</span> : (
            <div className="fuse-pips" role="group" aria-label={`${left} ${left === 1 ? 'match' : 'matches'} left`}>
              {Array.from({ length: MATCHES }, (_, i) => <i key={i} className={i < used ? 'spent' : ''} aria-hidden="true" />)}
            </div>
          )}
          <button className="fuse-icon" aria-label="Settings" aria-expanded={opts} onClick={() => setOpts(!opts)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <path d="M4 6h4m4 0h8M4 12h8m4 0h4M4 18h2m4 0h10" />
              <circle cx="10" cy="6" r="2" />
              <circle cx="14" cy="12" r="2" />
              <circle cx="8" cy="18" r="2" />
            </svg>
          </button>
          <button
            className="fuse-icon"
            aria-label="Sound"
            aria-pressed={!muted}
            onClick={() => {
              setMuted(!muted);
              setMute(!muted);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 9h4l5-4v14l-5-4H3z" />
              {muted ? <path d="m16 10 4 4m0-4-4 4" /> : <path d="M16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />}
            </svg>
          </button>
        </div>
      </header>
      {opts && (
        <div className="fuse-opts">
          <label>
            <input type="checkbox" checked={prefs.motion} onChange={() => toggle('motion')} /> Reduce motion
          </label>
          <label>
            <input type="checkbox" checked={prefs.flash} onChange={() => toggle('flash')} /> Reduce flashing
          </label>
        </div>
      )}
      <canvas
        ref={canvas}
        className="fuse-canvas"
        role="img"
        aria-label={`${title}: a ${board.w} by ${board.h} board with ${board.pieces.length} pieces, ${board.sparks === 2 ? 'two sparks: light two pieces together' : 'one spark'}. Mouse or touch to play.`}
      />
      {saveFailed ? <p className="fuse-msg" role="status">Couldn't save this match. Reload to continue.</p> : !done && <p className="fuse-msg" role="status" aria-live="polite">{(armed === 1 ? hint : msg) || hint}</p>}
      {!done && !saveFailed && <PieceGuide defaultOpen={newPlayer} />}
      {(done || practice) && (
        <section className="fuse-result" ref={resultRef}>
          {done && (
            <>
              <div className="fuse-card">
                <h2>{done.swept ? `Swept on match ${done.swept}` : `No sweep · best ${Math.round(done.best * 100)}%`}</h2>
                <ul className="fuse-attempts" role="list">
                  {done.rows.split('\n').map((row, index) => <li key={index}>{row}</li>)}
                </ul>
              </div>
              <div>
                <button className="fuse-play" disabled={copyStatus === 'copying'} onClick={() => void copyResult()}>
                  Copy result
                </button>
                <p className={copyStatus === 'failed' ? 'fuse-copy-status failed' : 'fuse-copy-status'} role="status">
                  {copyStatus === 'copied' ? 'Copied' : copyStatus === 'failed' ? "Couldn't copy result. Try again." : ''}
                </p>
              </div>
            </>
          )}
          {children}
          {replay === 'queued' || replay === 'playing' ? <p className="fuse-msg" role="status">Here is one sweep…</p> : null}
          {done && heat?.some((n) => n > 0) && replay !== 'queued' && replay !== 'playing' && (
            <button className="link" onClick={() => setShowHeat(!showHeat)}>
              {showHeat ? 'Hide the heatmap' : 'See where Reddit lit first'}
            </button>
          )}
          {done && !done.swept && !practice && !replay && (
            <button
              className="link"
              onClick={() => {
                // The scored day is over: replay one real sweep. No save; onResult sees replayRef and stops there.
                const s = stage.current;
                const w = solve(board).sweeps[0];
                if (!s || !w) return;
                setShowHeat(false);
                clearTimeout(resultTimer.current);
                replayRef.current = w;
                canvas.current?.scrollIntoView({ block: 'nearest', behavior: prefs.motion ? 'auto' : 'smooth' });
                if (s.busy) return setReplay('queued'); // onReady plays it
                s.reset();
                s.play(w);
                setReplay('playing');
              }}
            >
              Show me a sweep
            </button>
          )}
          {done && !practice && replay !== 'queued' && replay !== 'playing' && (
            <button
              className="link"
              onClick={() => {
                clearTimeout(resultTimer.current);
                state.current.practice = true;
                setPractice(true);
                setDone(null);
                setMsg("Practice round. It doesn't count, so try anything.");
                const s = stage.current;
                if (s) {
                  s.reset();
                  s.locked = false;
                }
              }}
            >
              Practice: find the sweep
            </button>
          )}
        </section>
      )}
    </div>
  );
}
