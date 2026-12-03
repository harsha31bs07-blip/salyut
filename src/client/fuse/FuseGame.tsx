// Fuse game screen: React chrome around the canvas Stage.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Board } from '../../shared/fuse/index';
import { MATCHES, type PlayedMatch } from '../../shared/api';
import { summary, toResult, type FuseResult } from './result';
import { isMuted, setMuted, unlockAudio } from './audio';
import { unlockHaptics } from './haptics';
import { getPrefs, setPref, type Prefs } from './prefs';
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
}

export function FuseGame({ board, title, subtitle, played, onMatch, onDone, heat, children }: FuseGameProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const [matches, setMatches] = useState<MatchResult[]>(() => (played ?? []).map((m) => toResult(m, board.pieces.length)));
  const [practice, setPractice] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [armed, setArmed] = useState(0);
  const [msg, setMsg] = useState('');
  const [muted, setMute] = useState(isMuted());
  const [done, setDone] = useState<FuseResult | null>(() => summary(matches));
  const [copyStatus, setCopyStatus] = useState<'' | 'copying' | 'copied' | 'failed'>('');
  const [showHeat, setShowHeat] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(getPrefs);
  const [opts, setOpts] = useState(false);
  const state = useRef({ matches, practice });
  const pending = useRef<Promise<boolean> | null>(null);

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
          setDone(res);
          onDone?.(res, all);
        } else setMsg(`${r.n - r.count} still standing · ${MATCHES - all.length === 1 ? 'last match' : `${MATCHES - all.length} matches to go`}`);
      });
    },
    [onDone],
  );

  useEffect(() => {
    const s = new Stage(canvas.current!, board, {
      onArmed: (a) => setArmed(a.length),
      onFire,
      onResult,
      onReady: () => undefined,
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

  useEffect(() => {
    stage.current?.showHeat(showHeat && done && !practice ? (heat ?? null) : null);
  }, [showHeat, heat, done, practice]);

  const used = matches.length;
  const left = MATCHES - used;
  const hint = done
    ? ''
    : board.sparks === 2
      ? armed === 1
        ? 'Now pick the second piece.'
        : 'Pick two pieces to light together.'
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
            aria-label={muted ? 'Sound off' : 'Sound on'}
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
      <canvas ref={canvas} className="fuse-canvas" />
      {saveFailed ? <p className="fuse-msg" role="status">Couldn't save this match. Reload to continue.</p> : !done && <p className="fuse-msg">{msg || hint}</p>}
      {!done && !saveFailed && <PieceGuide />}
      {(done || practice) && (
        <section className="fuse-result">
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
          {done && heat?.some((n) => n > 0) && (
            <button className="link" onClick={() => setShowHeat(!showHeat)}>
              {showHeat ? 'Hide the heatmap' : 'See where Reddit lit first'}
            </button>
          )}
          {done && !practice && (
            <button
              className="link"
              onClick={() => {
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
