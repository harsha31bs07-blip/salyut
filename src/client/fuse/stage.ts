// Canvas stage for Fuse: draws the board, runs a match as timed waves, and owns the effects.
// Rules come from the shared engine; this file only animates what run() says.

import { blastCells, edges, run, type Board, type Piece } from '../../shared/fuse/index';
import type { MatchResult } from '../../shared/fuse/result';
import { playBurst, playFizz, playFizzle, playRewind, playStamp, playSweep, playTick, playWave } from './audio';
import { hapticBang, hapticFizzle, hapticSweep, hapticTap, hapticWave } from './haptics';
import { getPrefs } from './prefs';

export type { MatchResult } from '../../shared/fuse/result';

/** Time between waves, ms. */
const WAVE_MS = 115;
/** Rewind step per wave after a fizzle, ms. */
const REW_MS = 60;
/** Live particle cap for low-end phones; the oldest particle goes first. */
const MAX_PARTICLES = 250;
const easeOutBack = (x: number): number => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
const easeInBack = (x: number): number => 2.7 * x ** 3 - 1.7 * x ** 2;

interface Theme {
  /** Top of the night sky. */
  paper: string;
  /** Bottom of the sky gradient. */
  paper2: string;
  grid: string;
  /** Near-black ink: outlines and shadows. */
  ink: string;
  /** Label cream: lettering and highlights on the night board. */
  cream: string;
  /** Cracker. */
  red: string;
  /** Amber fold of the star, also used for unoutlined marks on paper. */
  star: string;
  /** Row rocket. */
  row: string;
  /** Column rocket. */
  col: string;
  /** Sunflower face of the star and highlights in the fireworks. */
  gold: string;
  /** Damp bands. */
  damp: string;
  /** Dark spark tip: the high-contrast speck in every burst. */
  tip: string;
  /** Steam puff off a damp piece. */
  steam: string;
}
/** Daylight matchbox: ivory board, solid earthy inks. The same light board in light and dark Reddit themes. */
const DAYLIGHT: Theme = {
  paper: '#fffaef', paper2: '#fffaef', grid: '#d8c9b4', ink: '#32241f', cream: '#fffdf7',
  red: '#b5432f', star: '#ba880e', row: '#234d73', col: '#429583', gold: '#f3c43b',
  damp: '#57544a', tip: '#873822', steam: '#756a5f',
};
const LIGHT: Theme = DAYLIGHT;
const DARK: Theme = DAYLIGHT;
const RAY_DIRECTIONS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;
const NO_DASH: number[] = [];
const PREVIEW_DASH = [4, 5];
/** Pointer travel (CSS px) that turns a press into a scroll. */
const DRAG_PX = 10;
/** Opacity of a piece a failed match already lit (it cannot be the one-spark sweep). */
const RULED_ALPHA = 0.35;
const DAMP_DASH = [4, 4];
const DUD_DASH = [3, 4];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
  size: number;
  smoke?: boolean;
}
interface Shell {
  p: Piece;
  t0: number;
  color: string;
  /** Pieces in the blast, as cells, used for comets and streaks. */
  life: number;
  /** Flash strength 0..1 (limited for WCAG 2.3.1 and the reduce-flash setting). */
  flash: number;
  /** Star heads have split into crossettes. */
  crossed?: boolean;
}
interface Link {
  from: number;
  to: number;
  wave: number;
}
interface Anim {
  starts: number[];
  waves: number[][];
  goneWave: number[];
  t0: number;
  next: number;
  end: number;
  count: number;
  links: Link[];
  swept: boolean;
  /** Where the final wave goes off: the push-in focus. */
  focus: [number, number];
}
interface Rocket {
  x: number;
  ty: number;
  t0: number;
  color: string;
  done: boolean;
  /** The gold chrysanthemum that closes a sweep. */
  big?: boolean;
}

export interface StageHooks {
  onArmed(armed: number[]): void;
  onFire?(starts: number[]): void;
  onResult(r: MatchResult): void;
  /** Called when the stage is ready for the next match (after a fizzle reset). */
  onReady(): void;
}

/** Inner board margin, in cells. */
const MARGIN = 0.12;

export class Stage {
  /** Render a piece's unlit sticker art for the guide. */
  static pieceIcon(kind: 'cracker' | 'star' | 'row' | 'col', px: number): string {
    const stage = Object.create(Stage.prototype) as Stage;
    stage.cell = px / 1.2;
    stage.dpr = Math.min(2, window.devicePixelRatio || 1);
    stage.theme = matchMedia('(prefers-color-scheme: dark)').matches ? DARK : LIGHT;
    const ctx = stage.spriteContext(px);
    const color = kind === 'cracker' ? stage.theme.red
      : kind === 'star' ? stage.theme.star
        : kind === 'row' ? stage.theme.row : stage.theme.col;
    if (kind === 'cracker') stage.artCracker(ctx, color, false);
    else if (kind === 'star') stage.artStar(ctx, color, false);
    else {
      if (kind === 'col') ctx.rotate(Math.PI / 2);
      stage.artRocket(ctx, color, false);
    }
    return ctx.canvas.toDataURL('image/png');
  }

  private ctx: CanvasRenderingContext2D;
  private cell = 48;
  private dpr = 1;
  private deviceDpr = 0;
  private theme: Theme = LIGHT;
  private scheme = matchMedia('(prefers-color-scheme: dark)');
  private schemeDark = this.scheme.matches;
  private redraw = true;
  private sky = document.createElement('canvas');
  private dots = document.createElement('canvas');
  private dotPad = 0;
  private pieceSprites = new Map<Piece['k'], HTMLCanvasElement[]>();
  /** Inner margin around the grid, CSS px, and the canvas CSS width including it. */
  private margin = 0;
  private cssWidth = 0;
  private spark!: HTMLCanvasElement;
  private rocketCap!: HTMLCanvasElement;
  private at: Int16Array;
  private e: number[][];
  private gone: Uint8Array;
  private hit: Uint8Array;
  private armed: number[] = [];
  private preview = -1;
  private previewUntil = 0;
  private duds: number[] = [];
  /** Pieces a failed scored match already lit (1 spark): they cannot be the sweep, so they are drawn faded. */
  private ruled = new Set<number>();
  private anim: Anim | null = null;
  private particles: Particle[] = [];
  private shells: Shell[] = [];
  private scorch: HTMLCanvasElement;
  private sctx: CanvasRenderingContext2D;
  private hasScorch = false;
  private combo = { n: 0, t: 0 };
  /** Sim clock (ms): slows for the last wave, stops for the hit-stop. */
  private st = 0;
  private scale = 1;
  private hitStopUntil = 0;
  /** Real time until which the final-wave punch-in holds. */
  private punchUntil = 0;
  private zoom = 1;
  private focus: [number, number] = [0, 0];
  private rockets: Rocket[] = [];
  private stampAt = -1;
  private rewind: { t0: number; waves: number[][]; end: number } | null = null;
  private rewindTimer = 0;
  private back: Float64Array;
  private goneAt: Float64Array;
  private scorchAlpha = 1;
  /** Text slammed onto the board after a sweep. */
  stampText = 'SWEPT';
  private shake = 0;
  /** First-tap counts per piece (the community heatmap), drawn over the board when set. */
  private heat: number[] | null = null;
  /** Which pieces were gone before the heatmap brought them back. */
  private heatGone: Uint8Array | null = null;
  private boardFlash = 0;
  private raf = 0;
  private press: { idx: number; timer: number; long: boolean; x: number; y: number; id: number } | null = null;
  private dead = false;
  locked = false;
  reduced = false;
  /** Reduce flashing: no board flash, faint salute flashes. */
  noFlash = false;
  /** Real times of recent big flashes (at most 3 per second). */
  private flashes: number[] = [];

  constructor(
    private canvas: HTMLCanvasElement,
    private board: Board,
    private hooks: StageHooks,
  ) {
    this.ctx = canvas.getContext('2d')!;
    // Canvas text does not trigger webfont loads by itself.
    void document.fonts?.load("800 20px 'Baloo 2'");
    void document.fonts?.load("20px 'Bungee'");
    this.at = new Int16Array(board.w * board.h);
    this.e = edges(board);
    this.gone = new Uint8Array(board.pieces.length);
    this.hit = new Uint8Array(board.pieces.length);
    this.back = new Float64Array(board.pieces.length).fill(-1e9);
    this.goneAt = new Float64Array(board.pieces.length).fill(-1e9);
    this.scorch = document.createElement('canvas');
    this.sctx = this.scorch.getContext('2d')!;
    this.index();
    const pr = getPrefs();
    this.reduced = pr.motion;
    this.noFlash = pr.flash;
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointercancel', this.cancel);
    canvas.addEventListener('pointerleave', this.cancel);
    canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.rewindTimer);
    if (this.press) clearTimeout(this.press.timer);
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointermove', this.move);
    this.canvas.removeEventListener('pointercancel', this.cancel);
    this.canvas.removeEventListener('pointerleave', this.cancel);
  }

  /** Pieces lit by a finished match, drawn still: its print, with the survivors left standing. */
  private print: number[] | null = null;

  /** Show a finished match without playing it (the splash for a returning player). */
  showPrint(starts: number[]): void {
    this.reset();
    this.print = starts;
    this.drawPrint();
  }

  private drawPrint(): void {
    const starts = this.print;
    if (!starts) return;
    this.sctx.clearRect(0, 0, this.scorch.width, this.scorch.height);
    const r = run(this.board, starts, this.e);
    const links = this.makeLinks(r.waves);
    r.waves.forEach((w, wi) =>
      w.forEach((i) => {
        this.gone[i] = 1;
        for (const l of links) if (l.to === i && l.wave === wi) this.fuseLine(l.from, i, wi);
        this.stamp(this.board.pieces[i]!, wi);
      }),
    );
    this.redraw = true;
  }

  /** Fit the canvas to a CSS width. */
  resize(width: number): void {
    // An inner margin of MARGIN cells keeps edge pieces, their ink shadow and the armed ring inside the frame.
    const cell = Math.floor(width / (this.board.w + 2 * MARGIN));
    if (cell < 1) return;
    const m = Math.round(cell * MARGIN);
    const bw = cell * this.board.w;
    const bh = cell * this.board.h;
    const w = bw + 2 * m;
    const h = bh + 2 * m;
    this.deviceDpr = window.devicePixelRatio || 1;
    const dpr = Math.min(2, this.deviceDpr, Math.sqrt(1_200_000 / (w * h)));
    const theme = this.scheme.matches ? DARK : LIGHT;
    const sameSize = this.pieceSprites.size && cell === this.cell && dpr === this.dpr;
    if (sameSize && theme === this.theme) return;
    this.cell = cell;
    this.margin = m;
    this.cssWidth = w;
    this.dpr = dpr;
    this.theme = theme;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    this.canvas.width = pw;
    this.canvas.height = ph;
    if (!sameSize) {
      this.scorch.width = Math.round(bw * dpr);
      this.scorch.height = Math.round(bh * dpr);
      this.hasScorch = false;
    }
    this.sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cacheBackground(w, h);
    this.cachePieces();
    if (!sameSize) this.drawPrint();
    this.redraw = true;
  }

  get busy(): boolean {
    return this.anim !== null || this.rewind !== null || this.finaleUntil > this.st;
  }
  private finaleUntil = 0;

  /** Fade these pieces at rest (not while a chain runs or when armed); [] clears. Survives reset(). */
  setRuledOut(ids: readonly number[]): void {
    this.ruled = new Set(ids);
    this.redraw = true;
  }

  /** Fresh board for a new match (also used for practice). */
  reset(): void {
    clearTimeout(this.rewindTimer);
    this.print = null;
    this.finaleUntil = 0;
    this.redraw = true;
    this.heat = null;
    this.heatGone = null;
    this.gone.fill(0);
    this.hit.fill(0);
    this.armed = [];
    this.duds = [];
    this.sctx.clearRect(0, 0, this.scorch.width, this.scorch.height);
    this.hasScorch = false;
    this.combo = { n: 0, t: 0 };
    this.rockets = [];
    this.stampAt = -1;
    this.stampHit = false;
    this.rewind = null;
    this.punchUntil = 0;
    this.scorchAlpha = 1;
    this.hooks.onArmed([]);
  }

  private index(): void {
    this.at.fill(-1);
    this.board.pieces.forEach((p, i) => (this.at[p.y * this.board.w + p.x] = i));
  }

  // ---- input ----

  private cellAt(ev: PointerEvent): number {
    const r = this.canvas.getBoundingClientRect();
    const k = r.width / this.cssWidth; // CSS scale of the canvas, if any
    const x = Math.floor((ev.clientX - r.left - this.margin * k) / (this.cell * k));
    const y = Math.floor((ev.clientY - r.top - this.margin * k) / (this.cell * k));
    if (x < 0 || y < 0 || x >= this.board.w || y >= this.board.h) return -1;
    return this.at[y * this.board.w + x]!;
  }

  private down = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return; // a right or middle click never spends a match
    if (this.locked || this.busy || this.press) return; // one finger at a time
    const idx = this.cellAt(ev);
    if (idx < 0) return;
    ev.preventDefault();
    const press = { idx, long: false, timer: 0, x: ev.clientX, y: ev.clientY, id: ev.pointerId };
    press.timer = window.setTimeout(() => {
      press.long = true;
      this.preview = idx;
      this.previewUntil = Infinity;
      playTick();
    }, 320);
    this.press = press;
  };

  private up = (ev: PointerEvent): void => {
    const p = this.press;
    if (!p || ev.pointerId !== p.id) return;
    this.press = null;
    clearTimeout(p.timer);
    if (p.long) {
      this.previewUntil = this.st + 900;
      return;
    }
    this.tap(p.idx);
  };

  /** A finger that travels is scrolling the page (touch-action: pan-y), not tapping: never spend a match on it. */
  private move = (ev: PointerEvent): void => {
    const p = this.press;
    if (!p && ev.pointerType === 'mouse') {
      // Desktop: a pointer cursor over pieces, and the blast preview on hover (touch keeps the long press).
      const idx = this.locked || this.busy ? -1 : this.cellAt(ev);
      this.canvas.style.cursor = idx >= 0 ? 'pointer' : 'default';
      if (idx !== this.preview) {
        this.preview = idx;
        this.previewUntil = Infinity;
        this.redraw = true;
      }
      return;
    }
    if (p && ev.pointerId === p.id && !p.long && Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > DRAG_PX) this.cancel();
  };

  private cancel = (ev?: PointerEvent): void => {
    if (ev && this.press && ev.pointerId !== this.press.id) return;
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
    this.preview = -1;
  };

  private tap(idx: number): void {
    if (this.locked || this.busy) return;
    this.redraw = true;
    this.preview = -1;
    if (this.board.sparks === 1) return this.fire([idx]);
    const k = this.armed.indexOf(idx);
    if (k >= 0) this.armed.splice(k, 1);
    else this.armed.push(idx);
    playTick();
    hapticTap();
    this.hooks.onArmed([...this.armed]);
    if (this.armed.length === this.board.sparks) this.fire([...this.armed]);
  }

  /** Overlay where everyone's first tap landed (counts per piece), or clear it with null. */
  showHeat(counts: number[] | null): void {
    this.redraw = true;
    if (!counts?.some((n) => n > 0)) {
      if (this.heat && this.heatGone) this.gone.set(this.heatGone);
      this.heat = null;
      this.heatGone = null;
      return;
    }
    // Bring the whole board back (a sweep leaves it empty) so the heat sits on the pieces; the print stays.
    this.heatGone ??= this.gone.slice();
    this.gone.fill(0);
    this.heat = counts;
  }

  /** Light pieces without a tap (the splash demo). Ignored while a match runs. */
  play(starts: number[]): void {
    if (!this.busy) this.fire(starts, false);
  }

  // ---- a match ----

  private fire(starts: number[], fromTap = true): void {
    if (fromTap) this.hooks.onFire?.(starts);
    this.print = null;
    this.heat = null;
    this.heatGone = null;
    this.gone.fill(0);
    this.hit.fill(0);
    this.duds = [];
    if (this.armed.length) {
      this.armed = [];
      this.hooks.onArmed([]);
    }
    this.sctx.clearRect(0, 0, this.scorch.width, this.scorch.height);
    this.hasScorch = false;
    this.scorchAlpha = 1;
    this.stampAt = -1;
    this.stampHit = false;
    this.rockets = [];
    this.combo = { n: 0, t: 0 };
    const r = run(this.board, starts, this.e);
    const goneWave = this.board.pieces.map(() => Infinity);
    r.waves.forEach((w, wi) => w.forEach((i) => (goneWave[i] = wi)));
    const now = this.st;
    const last = r.waves[r.waves.length - 1]!;
    const focus: [number, number] = [0, 0];
    for (const i of last) {
      focus[0] += (this.board.pieces[i]!.x + 0.5) / last.length;
      focus[1] += (this.board.pieces[i]!.y + 0.5) / last.length;
    }
    this.anim = {
      starts,
      waves: r.waves,
      goneWave,
      t0: now,
      next: 0,
      end: now + (r.waves.length - 1) * WAVE_MS + 560,
      count: r.count,
      links: this.makeLinks(r.waves),
      swept: r.count === this.board.pieces.length,
      focus,
    };
  }

  private trigger(wi: number): void {
    const a = this.anim!;
    const wave = a.waves[wi]!;
    const now = this.st;
    const flash = wave.some((i) => this.board.pieces[i]!.k === 'cracker') ? this.flashBudget() : 1;
    for (const i of wave) {
      const p = this.board.pieces[i]!;
      this.gone[i] = 1;
      this.goneAt[i] = now;
      this.burst(p, wi);
      this.shells.push({ p, t0: now, color: this.kindColor(p), life: p.k === 'cracker' ? 480 : 540, flash });
      for (const l of a.links) if (l.to === i && l.wave === wi) this.fuseLine(l.from, i, wi);
      this.stamp(p, wi);
      for (const j of this.e[i]!) {
        if (a.goneWave[j]! > wi + 1 && this.board.pieces[j]!.damp && !this.hit[j]) {
          this.hit[j] = 1;
          this.steam(j);
        }
      }
    }
    this.combo = { n: this.combo.n + wave.length, t: now };
    this.shake = Math.min(1, this.shake + 0.1 + wi * 0.03);
    playWave(wi, wave.map((i) => this.board.pieces[i]!.k));
    if (wi === 0 || wave.length >= 3) hapticBang();
    else hapticWave();
    // hit-stops: a short one on the first bang, a longer one on the wave that sweeps (off under Reduce Motion)
    if (!this.reduced && wi === 0 && a.waves.length > 1) this.hitStopUntil = performance.now() + 70;
    if (a.swept && wi === a.waves.length - 1) {
      this.hitStopUntil = performance.now() + 90;
      this.punchUntil = this.hitStopUntil + 150;
    }
  }

  private finish(): void {
    const a = this.anim!;
    this.anim = null;
    this.scale = 1;
    const n = this.board.pieces.length;
    const swept = a.count === n;
    const result = { starts: a.starts, count: a.count, n, swept };
    if (swept) {
      if (this.flashBudget() === 1) this.boardFlash = 0.4;
      playSweep();
      hapticSweep();
      this.launchFinale();
      setTimeout(() => !this.dead && this.hooks.onResult(result), 1500);
      return;
    }
    this.duds = this.board.pieces.map((_, i) => i).filter((i) => !this.gone[i]);
    for (const i of this.duds) this.steam(i, true);
    playFizzle();
    hapticFizzle();
    this.finaleUntil = this.st + 1e9; // stay busy until the rewind ends
    this.rewindTimer = window.setTimeout(() => {
      if (this.dead) return;
      this.duds = [];
      this.rewind = { t0: this.st, waves: a.waves, end: this.st + a.waves.length * REW_MS + 260 };
      playRewind();
    }, 1300);
    this.hooks.onResult(result);
  }

  /** Strength for the next big flash: full while under 3 per second (WCAG 2.3.1), faint otherwise. */
  private flashBudget(): number {
    if (this.noFlash) return 0.25;
    const t = performance.now();
    this.flashes = this.flashes.filter((f) => t - f < 1000);
    if (this.flashes.length >= 3) return 0.3;
    this.flashes.push(t);
    return 1;
  }

  /** Add a particle; when the cap is reached the oldest one goes. */
  private emit(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push(p);
  }

  /** Shells rise off the bottom and burst over the board, then the stamp slams down. */
  private launchFinale(): void {
    const { cell: c, board: b } = this;
    const cols = [this.theme.red, this.theme.row, this.theme.col, this.theme.red];
    const k = this.reduced ? 0 : 4;
    for (let i = 0; i < k; i++)
      this.rockets.push({
        x: c * b.w * ((i + 0.5) / k) + (Math.random() - 0.5) * c,
        ty: c * b.h * (0.2 + Math.random() * 0.35),
        t0: this.st + 60 + i * 110,
        color: cols[i]!,
        done: false,
      });
    // the last shell: one big gold chrysanthemum over the middle of the board
    this.rockets.push({ x: (c * b.w) / 2, ty: c * b.h * 0.36, t0: this.st + 60 + k * 110 + 120, color: this.theme.gold, done: false, big: true });
    this.stampLabel = this.stampText;
    this.stampAt = this.st + (k + 1) * 110 + 120 + 900;
    this.finaleUntil = this.stampAt + 500;
  }

  private stepFinale(now: number): void {
    this.rockets.forEach((r, ri) => {
      if (r.done || now < r.t0 + 460) return;
      r.done = true;
      if (r.big) {
        // a vermilion outer ring and a slower ochre inner one: a chrysanthemum that hangs and droops
        const m = this.reduced ? 16 : 40;
        for (const [ring, f] of [[0, 4.2], [1, 2.4]] as const)
          for (let i = 0; i < m; i++) {
            const ang = ((i + ring * 0.5) / m) * Math.PI * 2;
            const sp = this.cell * f * (0.95 + Math.random() * 0.1);
            this.emit({
              x: r.x, y: r.ty, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, age: 0,
              life: 1100 + Math.random() * 400, color: ring ? this.theme.gold : i % 5 ? this.theme.red : this.theme.tip, size: 2.2 + Math.random() * 1.6,
            });
          }
      } else {
        const m = 22;
        for (let i = 0; i < m; i++) {
          const ang = (i / m) * Math.PI * 2;
          const sp = this.cell * (2.4 + Math.random() * 0.8);
          this.emit({
            x: r.x, y: r.ty, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, age: 0,
            life: 600 + Math.random() * 400, color: r.color, size: 1.8 + Math.random() * 1.6,
          });
        }
      }
      this.shake = Math.min(1, this.shake + 0.12);
      playBurst(ri);
      hapticBang();
    });
    if (this.stampAt > 0 && !this.stampHit && now >= this.stampAt) {
      this.stampHit = true;
      this.shake = Math.min(1, this.shake + 0.4);
      playStamp();
      hapticBang();
    }
  }
  private stampHit = false;
  private stampLabel = '';

  private stepRewind(now: number): void {
    const r = this.rewind!;
    const W = r.waves.length;
    r.waves.forEach((w, wi) => {
      if (now < r.t0 + (W - 1 - wi) * REW_MS) return;
      for (const i of w)
        if (this.gone[i]) {
          this.gone[i] = 0;
          this.hit[i] = 0;
          this.back[i] = now;
        }
    });
    this.scorchAlpha = Math.max(0, 1 - (now - r.t0) / (r.end - r.t0));
    if (now >= r.end) {
      this.reset();
      this.hooks.onReady();
    }
  }

  /** Steam off a damp piece's first hit, or smoke off a piece the chain never reached. */
  private steam(i: number, dud = false): void {
    const p = this.board.pieces[i]!;
    const c = this.cell;
    if (!dud) playFizz();
    for (let k = 0; k < (this.reduced ? 2 : 6); k++)
      this.emit({
        x: (p.x + 0.5) * c + (Math.random() - 0.5) * c * 0.4, y: (p.y + 0.3) * c, vx: (Math.random() - 0.5) * c * 0.6,
        vy: -c * (0.6 + Math.random() * 0.8), age: 0, life: 700 + Math.random() * 500,
        color: dud ? this.theme.damp : this.theme.steam, size: c * 0.18, smoke: true,
      });
  }

  // ---- effects ----

  private kindColor(p: Piece): string {
    const t = this.theme;
    return p.k === 'cracker' ? t.red : t[p.k];
  }

  /** Who lit whom: for each piece going off in wave wi > 0, the piece in wave wi-1 whose blast reached it last. */
  private makeLinks(waves: number[][]): Link[] {
    const out: Link[] = [];
    for (let wi = 1; wi < waves.length; wi++)
      for (const j of waves[wi]!) {
        let from = -1;
        for (const i of waves[wi - 1]!) if (this.e[i]!.includes(j)) from = i;
        if (from >= 0) out.push({ from, to: j, wave: wi });
      }
    return out;
  }

  /** Ink of the print by wave: ochre where the chain started, deep brick where it ended. */
  private waveInk(wi: number): string {
    const k = Math.min(1, wi / 9);
    const mix = (x: number, y: number): number => Math.round(x + (y - x) * k);
    return `rgb(${mix(0x99, 0x8b)},${mix(0x61, 0x46)},${mix(0x15, 0x39)})`;
  }

  /** The print the chain leaves: a quiet halftone over the blast area and one solid mark where the piece stood. */
  private stamp(p: Piece, wi: number): void {
    this.hasScorch = true;
    const g = this.sctx;
    const c = this.cell;
    const cx = (p.x + 0.5) * c;
    const cy = (p.y + 0.5) * c;
    const ink = this.kindColor(p);
    const step = c / 4;
    g.fillStyle = ink;
    g.globalAlpha = 0.09;
    g.beginPath();
    for (const [x, y] of blastCells(this.board, p)) {
      const d = Math.hypot(x - p.x, y - p.y);
      const r = Math.max(0.7, step * 0.3 * (1 - Math.min(d, 4) / 5.5));
      for (let u = 0; u < 4; u++)
        for (let v = 0; v < 4; v++) {
          if (((u + v) & 1) !== 0) continue; // checker thins the screen
          const px = x * c + (u + 0.5) * step;
          const py = y * c + (v + 0.5) * step;
          g.moveTo(px + r, py);
          g.arc(px, py, r, 0, Math.PI * 2);
        }
    }
    g.fill();
    // scorch ring + solid centre mark, tinted by wave so the order of the chain reads afterwards
    g.globalAlpha = 0.5;
    g.strokeStyle = ink;
    g.lineWidth = c * 0.03;
    g.beginPath();
    g.arc(cx, cy, c * 0.2, 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = this.waveInk(wi);
    g.beginPath();
    g.arc(cx, cy, c * 0.1, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = this.theme.ink;
    g.lineWidth = c * 0.025;
    g.stroke();
  }

  /** Fuse line from the piece that lit it, in the wave's ink. */
  private fuseLine(from: number, to: number, wi: number): void {
    const a = this.board.pieces[from]!;
    const b = this.board.pieces[to]!;
    const c = this.cell;
    const g = this.sctx;
    g.strokeStyle = this.waveInk(wi);
    g.globalAlpha = 0.75;
    g.lineWidth = Math.max(1.5, c * 0.04);
    g.lineCap = 'round';
    g.setLineDash([c * 0.1, c * 0.08]);
    g.beginPath();
    g.moveTo((a.x + 0.5) * c, (a.y + 0.5) * c);
    g.lineTo((b.x + 0.5) * c, (b.y + 0.5) * c);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }

  private burst(p: Piece, wi: number): void {
    const c = this.cell;
    const cx = (p.x + 0.5) * c;
    const cy = (p.y + 0.5) * c;
    const col = this.kindColor(p);
    const count = this.reduced ? 5 : 10 + Math.min(wi, 6);
    if (p.k === 'cracker') {
      // a ring of embers: even spacing and one speed, so it reads as a round salute
      const s = c * (2.6 + Math.random() * 0.4);
      const off = Math.random() * Math.PI * 2;
      for (let i = 0; i < count; i++) {
        const a = off + (i / count) * Math.PI * 2;
        this.emit({
          x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s - c * 0.4, age: 0,
          life: 460 + Math.random() * 160, color: i % 4 ? col : this.theme.tip, size: 1.6 + Math.random(),
        });
      }
      return;
    }
    if (p.k === 'star') {
      // a few slow sparks; the crossettes come when the heads reach the ends of the arms
      for (let i = 0; i < count / 2; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = c * (0.6 + Math.random() * 1.2);
        this.emit({
          x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0,
          life: 320 + Math.random() * 200, color: i % 2 ? col : this.theme.tip, size: 1.2 + Math.random(),
        });
      }
      return;
    }
    // rocket: a comet tail of embers left along the axis
    const horiz = p.k === 'row';
    const span = (horiz ? this.board.w : this.board.h) * c;
    for (let i = 0; i < count; i++) {
      const along = (Math.random() - 0.5) * span * 0.9;
      const x = horiz ? Math.min(Math.max(cx + along, 0), span) : cx;
      const y = horiz ? cy : Math.min(Math.max(cy + along, 0), span);
      const a = Math.random() * Math.PI * 2;
      const s = c * (0.3 + Math.random() * 0.6);
      this.emit({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: -Math.abs(along / span) * 220, life: 420 + Math.random() * 260,
        color: i % 3 ? col : this.theme.tip, size: 1.1 + Math.random() * 1.2,
      });
    }
  }

  /** Star heads split in four when they reach the ends of their arms. */
  private crossette(s: Shell): void {
    const { cell: c, board: b } = this;
    const p = s.p;
    const n = this.reduced ? 2 : 4;
    for (const [dx, dy] of RAY_DIRECTIONS) {
      const edge = dx < 0 ? p.x : dx > 0 ? b.w - 1 - p.x : dy < 0 ? p.y : b.h - 1 - p.y;
      const reach = Math.min(3, edge);
      if (reach <= 0) continue;
      const hx = (p.x + 0.5 + dx * (reach + 0.45)) * c;
      const hy = (p.y + 0.5 + dy * (reach + 0.45)) * c;
      for (let i = 0; i < n; i++) {
        const a = Math.PI / 4 + (i / n) * Math.PI * 2;
        const sp = c * 1.6;
        this.emit({
          x: hx, y: hy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, age: 0,
          life: 300 + Math.random() * 120, color: i % 2 ? s.color : this.theme.gold, size: 1.5,
        });
      }
    }
  }

  // ---- drawing ----

  private frame = (real: number): void => {
    if (this.dead) return;
    if (this.schemeDark !== this.scheme.matches) {
      this.schemeDark = this.scheme.matches;
      this.redraw = true;
    }
    if ((window.devicePixelRatio || 1) !== this.deviceDpr || (this.scheme.matches ? DARK : LIGHT) !== this.theme) {
      this.resize(this.cssWidth);
    }
    const rdt = Math.min(48, real - (this.last || real));
    this.last = real;
    const a = this.anim;
    const slow = !!a && a.swept && !this.reduced && a.next === a.waves.length - 1;
    const target = real < this.hitStopUntil ? 0.08 : slow ? 0.35 : 1;
    this.scale += (target - this.scale) * Math.min(1, rdt / 70);
    const dt = rdt * this.scale;
    this.st += dt;
    const now = this.st;
    if (a) this.focus = a.focus;
    const zt = !this.reduced && (slow || real < this.punchUntil) ? 1.04 : 1;
    this.zoom += (zt - this.zoom) * Math.min(1, rdt / 140);
    if (a) {
      while (a.next < a.waves.length && now - a.t0 >= a.next * WAVE_MS) this.trigger(a.next++);
      if (a.next >= a.waves.length && now >= a.end) this.finish();
    }
    if (this.rockets.length || this.stampAt > 0) this.stepFinale(now);
    if (this.rewind) this.stepRewind(now);
    if (this.previewUntil !== Infinity && this.preview >= 0 && now > this.previewUntil) this.preview = -1;
    const grav = (this.cell * 9 * dt) / 1000;
    for (const p of this.particles) {
      p.age += dt;
      if (p.age < 0) continue;
      p.x += (p.vx * dt) / 1000;
      p.y += (p.vy * dt) / 1000;
      if (p.smoke) {
        p.vx *= Math.pow(0.97, dt / 16);
        p.vy *= Math.pow(0.97, dt / 16);
        p.size += dt * 0.02;
      } else {
        const d = Math.pow(0.985, dt / 16);
        p.vx *= d;
        p.vy = p.vy * d + grav;
      }
    }
    // compact in place: no new array every frame
    let live = 0;
    for (const p of this.particles) if (p.age < p.life) this.particles[live++] = p;
    this.particles.length = live;
    live = 0;
    for (const s of this.shells) {
      if (s.p.k === 'star' && !s.crossed && now - s.t0 >= s.life * 0.55) {
        s.crossed = true;
        this.crossette(s);
      }
      if (now - s.t0 < s.life) this.shells[live++] = s;
    }
    this.shells.length = live;
    this.shake *= Math.pow(0.92, rdt / 16);
    if (this.shake < 0.01) this.shake = 0;
    this.boardFlash *= Math.pow(0.955, rdt / 16);
    if (this.boardFlash < 0.01) this.boardFlash = 0;
    const moving = this.reduced && !!(a || this.rewind || this.particles.length || this.shells.length || this.preview >= 0 ||
      this.armed.length || this.boardFlash || this.zoom > 1.001 || this.rockets.some((r) => !r.done) ||
      (this.stampAt > 0 && now < this.stampAt + 80) || (this.combo.n && now < this.combo.t + 1400) ||
      this.back.some((t) => now - t < 320));
    if (!this.reduced || moving || this.redraw) this.draw(now);
    this.redraw = !this.reduced || moving;
    this.raf = requestAnimationFrame(this.frame);
  };
  private last = 0;

  private cacheBackground(W: number, H: number): void {
    const { cell: c, theme: t, board: b } = this;
    this.sky.width = this.canvas.width;
    this.sky.height = this.canvas.height;
    const ctx = this.sky.getContext('2d')!;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // flat ivory: no vignette, grain or stars; the grid dots carry the structure
    ctx.fillStyle = t.paper;
    ctx.fillRect(0, 0, W, H);

    // Keep the outer halves of the edge dots for frames that move the board inward.
    const pad = Math.ceil(2 * this.dpr);
    this.dotPad = pad / this.dpr;
    this.dots.width = this.canvas.width + pad * 2;
    this.dots.height = this.canvas.height + pad * 2;
    const dots = this.dots.getContext('2d')!;
    dots.setTransform(this.dpr, 0, 0, this.dpr, pad, pad);
    dots.fillStyle = t.grid;
    dots.beginPath();
    for (let y = 0; y <= b.h; y++)
      for (let x = 0; x <= b.w; x++) {
        dots.moveTo(x * c + 1.6, y * c);
        dots.arc(x * c, y * c, 1.6, 0, Math.PI * 2);
      }
    dots.fill();
  }

  private draw(now: number): void {
    const { ctx, cell: c, theme: t, board: b } = this;
    const W = c * b.w;
    const H = c * b.h;
    ctx.resetTransform();
    ctx.drawImage(this.sky, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, this.margin * this.dpr, this.margin * this.dpr);
    ctx.save();
    if (this.zoom > 1.001) {
      const fx = this.focus[0] * c;
      const fy = this.focus[1] * c;
      ctx.translate(fx, fy);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-fx, -fy);
    }
    if (this.shake && !this.reduced) {
      // trauma squared, capped at 8 px whatever the cell size
      const tr = this.shake * this.shake * Math.min(1, 8 / (c * 0.2));
      const t = this.last;
      const ox = (Math.sin(t * 0.041) + Math.sin(t * 0.067 + 1.3)) * 0.5;
      const oy = (Math.sin(t * 0.053 + 2.1) + Math.sin(t * 0.029 + 0.4)) * 0.5;
      const W2 = W / 2;
      const H2 = H / 2;
      ctx.translate(W2 + ox * c * 0.2 * tr, H2 + oy * c * 0.2 * tr);
      ctx.rotate(Math.sin(t * 0.037 + 0.7) * 0.012 * tr);
      ctx.translate(-W2, -H2);
    }

    ctx.drawImage(this.dots, -this.dotPad, -this.dotPad, this.dots.width / this.dpr, this.dots.height / this.dpr);

    // the print: scorch and fuse lines left by the chain
    if (this.hasScorch) {
      ctx.globalAlpha = this.scorchAlpha;
      ctx.drawImage(this.scorch, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    // long-press preview: dotted outline of the blast area
    if (this.preview >= 0) {
      const p = b.pieces[this.preview]!;
      ctx.strokeStyle = this.kindColor(p);
      ctx.globalAlpha = this.reduced ? 0.8 : 0.65 + 0.25 * Math.sin(now / 120);
      ctx.lineWidth = 2;
      ctx.setLineDash(PREVIEW_DASH);
      for (const [x, y] of blastCells(b, p)) ctx.strokeRect(x * c + 4, y * c + 4, c - 8, c - 8);
      ctx.setLineDash(NO_DASH);
      ctx.globalAlpha = 1;
    }

    // pieces
    for (let i = 0; i < b.pieces.length; i++) {
      const p = b.pieces[i]!;
      const cx = (p.x + 0.5) * c;
      const cy = (p.y + 0.5) * c;
      const ga = now - this.goneAt[i]!;
      if (this.gone[i] && ga < 210 && !this.reduced) {
        // swell, then shrink away with a little anticipation
        const sc = ga < 60 ? 1 + 0.3 * Math.sin((ga / 60) * (Math.PI / 2)) : 1.3 * (1 - easeInBack((ga - 60) / 150));
        if (sc > 0.02) this.drawPiece(p, cx, cy, i, now, sc);
      }
      if (this.gone[i]) continue;
      this.drawPiece(p, cx, cy, i, now);
    }

    // smoke and steam
    for (const p of this.particles) {
      if (!p.smoke) continue;
      ctx.globalAlpha = 0.35 * Math.max(0, 1 - p.age / p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // shells: light on dark
    ctx.globalCompositeOperation = 'source-over';
    for (const s of this.shells) this.drawShell(s, now);
    for (const r of this.rockets) {
      if (r.done || now < r.t0) continue;
      const k = (now - r.t0) / 460;
      const y = H + (r.ty - H) * (1 - (1 - k) ** 2);
      const g = ctx.createLinearGradient(r.x, y + c * 1.6, r.x, y);
      g.addColorStop(0, 'rgba(255,250,239,0)');
      g.addColorStop(1, r.color);
      ctx.strokeStyle = g;
      ctx.lineWidth = c * 0.12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(r.x + Math.sin(now / 30) * 1.5, y + c * 1.6);
      ctx.lineTo(r.x, y);
      ctx.stroke();
      ctx.fillStyle = this.theme.gold;
      ctx.beginPath();
      ctx.arc(r.x, y, c * 0.09, 0, Math.PI * 2);
      ctx.fill();
    }
    // sparks: opaque ink dashes on paper (additive light would vanish on ivory)
    for (const p of this.particles) {
      if (p.smoke || p.age < 0) continue;
      const pf = Math.max(0, 1 - p.age / p.life);
      ctx.globalAlpha = Math.min(1, pf * 2.2);
      ctx.strokeStyle = p.color;
      ctx.lineCap = 'round';
      ctx.lineWidth = (p.size * 0.9 + 0.8) * (0.45 + 0.55 * pf);
      ctx.beginPath();
      ctx.moveTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // chain counter
    if (this.combo.n > 0) {
      const age = now - this.combo.t;
      const fade = this.anim ? 1 : Math.max(0, 1 - (age - 900) / 500);
      if (fade > 0) {
        const pop = 1 + 0.45 * Math.exp(-age / 110) * Math.cos(age / 38);
        ctx.save();
        ctx.translate(c * 0.35, c * 0.2);
        ctx.scale(pop, pop);
        ctx.globalAlpha = fade;
        ctx.textBaseline = 'top';
        ctx.font = `800 ${Math.round(c * 0.8)}px 'Baloo 2', ui-rounded, system-ui, sans-serif`;
        ctx.fillStyle = t.gold;
        ctx.fillText(String(this.combo.n), 1.5, 1.2);
        ctx.fillStyle = t.red;
        ctx.fillText(String(this.combo.n), 0, 0);
        ctx.restore();
      }
    }

    if (this.stampAt > 0 && now >= this.stampAt && !this.heat) this.drawStamp(now - this.stampAt);

    if (this.heat) this.drawHeat();

    if (this.boardFlash) {
      // no full-board wash on paper: an ochre frame pulses in from the board edge
      const lw = c * 0.3 * this.boardFlash;
      ctx.globalAlpha = Math.min(1, this.boardFlash * 1.6);
      ctx.strokeStyle = t.gold;
      ctx.lineWidth = lw;
      ctx.strokeRect(lw / 2, lw / 2, W - lw, H - lw);
      ctx.globalAlpha = 1;
    }
  }

  private drawHeat(): void {
    const { ctx, cell: c, board: b, theme: t } = this;
    const counts = this.heat!;
    let max = 0;
    let total = 0;
    for (const n of counts) {
      max = Math.max(max, n);
      total += n;
    }
    total ||= 1;
    ctx.save();
    // ivory veil so the percentages sit above the board, not inside it
    ctx.fillStyle = 'rgba(255,250,239,0.8)';
    ctx.fillRect(0, 0, c * b.w, c * b.h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(c * 0.3)}px 'Baloo 2', ui-rounded, system-ui, sans-serif`;
    for (let i = 0; i < b.pieces.length; i++) {
      const n = counts[i] ?? 0;
      if (!n) continue;
      const p = b.pieces[i]!;
      const k = n / max;
      const cx = (p.x + 0.5) * c;
      const cy = (p.y + 0.5) * c;
      // heat-high / heat-mid / heat-low with a hairline edge
      const hot = k > 0.66;
      ctx.fillStyle = hot ? '#903f2d' : k > 0.33 ? '#f4d99f' : '#dfece1';
      ctx.strokeStyle = '#917b66';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, c * (0.26 + 0.2 * k), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = hot ? t.cream : t.ink;
      ctx.fillText(`${Math.round((n / total) * 100)}%`, cx, cy);
    }
    ctx.restore();
  }

  /** Rubber stamp: slams in from large with overshoot; vermilion on a paper patch, ochre a hair off register. */
  private drawStamp(age: number): void {
    const { ctx, cell: c, board: b, theme: t } = this;
    const k = Math.min(1, age / 240);
    const sc = this.reduced ? 1 : k < 1 ? 2.4 - 1.4 * easeOutBack(k) : 1;
    const squash = this.reduced ? 1 : 1 + 0.12 * Math.max(0, 1 - Math.abs(age - 240) / 90);
    ctx.save();
    ctx.translate((c * b.w) / 2, (c * b.h) / 2);
    ctx.rotate(-0.12);
    ctx.scale(sc * squash, sc / squash);
    ctx.globalAlpha = Math.min(1, age / 80);
    ctx.font = Math.round(c * 0.62) + "px 'Bungee', 'Baloo 2', system-ui, sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = this.stampLabel;
    const w = ctx.measureText(text).width + c * 0.7;
    const h = c * 1.15;
    ctx.fillStyle = t.cream;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    for (const [dx, dy, col] of [[1.5, 1.2, t.gold], [0, 0, t.red]] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 4;
      ctx.strokeRect(-w / 2 + dx, -h / 2 + dy, w, h);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-w / 2 + 5 + dx, -h / 2 + 5 + dy, w - 10, h - 10);
      ctx.fillStyle = col;
      ctx.fillText(text, dx, dy + 1);
    }
    ctx.restore();
  }

  /** One detonation: salute for crackers, comets along the arms for stars, a whistling streak for rockets. */
  private drawShell(s: Shell, now: number): void {
    const { ctx, cell: c, board: b } = this;
    const p = s.p;
    const cx = (p.x + 0.5) * c;
    const cy = (p.y + 0.5) * c;
    const k = (now - s.t0) / s.life; // 0..1
    const ease = 1 - (1 - Math.min(1, k * 1.6)) ** 3;
    ctx.lineCap = 'round';
    if (p.k === 'cracker') {
      const f0 = this.noFlash ? 0 : Math.max(0, 1 - k * 2.6);
      const flash = f0 * f0 * (3 - 2 * f0) * s.flash;
      // on paper: a flat ink tint over the 3x3 footprint, then a square outline opening to its edge
      const x0 = Math.max(0, p.x - 1) * c;
      const y0 = Math.max(0, p.y - 1) * c;
      const x1 = Math.min(b.w, p.x + 2) * c;
      const y1 = Math.min(b.h, p.y + 2) * c;
      if (flash > 0) {
        ctx.globalAlpha = 0.14 * flash;
        ctx.fillStyle = s.color;
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
      const r = c * (0.3 + ease * 1.2);
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.6 * (1 - k) ** 1.5 + 0.6;
      ctx.strokeRect(Math.max(x0, cx - r), Math.max(y0, cy - r), Math.min(x1, cx + r) - Math.max(x0, cx - r), Math.min(y1, cy + r) - Math.max(y0, cy - r));
      ctx.globalAlpha = 1;
      return;
    }
    // heads travel along rays; each ray is clipped to the board
    const reach = p.k === 'star' ? 3 : 99;
    const sp = p.k === 'star' ? ease : Math.min(1, k * 3.2);
    const fade = Math.max(0, 1 - Math.max(0, k - 0.45) / 0.55);
    const end = p.k === 'row' ? 2 : 4;
    for (let i = p.k === 'col' ? 2 : 0; i < end; i++) {
      const [dx, dy] = RAY_DIRECTIONS[i]!;
      const edge = dx < 0 ? p.x : dx > 0 ? b.w - 1 - p.x : dy < 0 ? p.y : b.h - 1 - p.y;
      const n = Math.min(reach, edge);
      if (n <= 0) continue;
      const len = (n + 0.45) * c * sp;
      const tail = Math.min(len, c * (p.k === 'star' ? 1.4 : 3));
      const hx = cx + dx * len;
      const hy = cy + dy * len;
      const tx = hx - dx * tail;
      const ty = hy - dy * tail;
      const g = ctx.createLinearGradient(tx, ty, hx, hy);
      g.addColorStop(0, 'rgba(255,250,239,0)');
      g.addColorStop(1, s.color);
      ctx.globalAlpha = fade;
      ctx.strokeStyle = g;
      ctx.lineWidth = c * (p.k === 'star' ? 0.13 : 0.16);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillStyle = this.theme.tip;
      ctx.beginPath();
      ctx.arc(hx, hy, c * 0.09, 0, Math.PI * 2);
      ctx.fill();
    }
    const core = this.noFlash ? 0 : Math.max(0, 1 - k * 3);
    ctx.globalAlpha = core * 0.35;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(cx, cy, c * (0.2 + 0.25 * core), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  private drawPiece(p: Piece, cx: number, cy: number, i: number, now: number, extra = 1): void {
    const { ctx, cell: c, theme: t } = this;
    const armed = this.armed.includes(i);
    const dud = this.duds.includes(i);
    const bob = armed ? Math.sin(now / 90) * c * 0.04 : 0;
    let breathe = this.reduced || this.anim ? 1 : 1 + 0.035 * Math.sin(now / 520 + i * 1.7);
    const a = this.anim;
    let glow = 0;
    if (a && a.goneWave[i] === a.next) {
      const left = a.t0 + a.next * WAVE_MS - now;
      if (left < 70) glow = 1 - Math.max(0, left) / 70;
      breathe *= 1 + 0.25 * glow;
    }
    const since = now - this.back[i]!;
    if (since < 320) breathe *= Math.max(0.05, easeOutBack(Math.max(0, since / 320)));
    const shiver = dud && !this.reduced ? Math.sin(now / 48 + i) * c * 0.025 : 0;
    const damp = p.damp && !this.hit[i];
    const base = this.ruled.has(i) && !armed && !a && !this.rewind ? RULED_ALPHA : 1;
    ctx.save();
    ctx.globalAlpha = base;
    ctx.translate(cx + shiver, cy + bob);
    ctx.scale(breathe * extra, breathe * extra);
    if (!this.reduced) {
      if (p.k === 'cracker') ctx.rotate(Math.sin(now / 340 + i * 1.3) * 0.06);
    }
    const sprite = this.pieceSprites.get(p.k)![(damp ? 2 : 0) + (glow > 0.5 ? 1 : 0)]!;
    const size = sprite.width / this.dpr;
    ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
    if (p.k !== 'star') {
      ctx.globalAlpha = (damp ? 0.78 : 1) * base;
      if (p.k === 'cracker') this.drawFuse(now, i);
      else this.drawRocketCaps(p.k === 'row', now, i);
      ctx.globalAlpha = base;
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (p.damp) {
      ctx.strokeStyle = t.damp;
      ctx.lineWidth = Math.max(1.5, c * 0.05);
      ctx.setLineDash(damp ? NO_DASH : DAMP_DASH);
      for (const r of damp ? [0.43, 0.52] : [0.47]) {
        ctx.beginPath();
        ctx.arc(0, 0, c * r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash(NO_DASH);
    }
    if (armed || dud) {
      ctx.strokeStyle = armed ? t.star : t.red;
      ctx.lineWidth = 3;
      ctx.setLineDash(dud ? DUD_DASH : NO_DASH);
      ctx.beginPath();
      ctx.arc(0, 0, c * 0.48, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---- piece art (drawn at the piece centre, one cell = c). Flat inks, hard outlines, one light from the top left. ----

  private spriteContext(w: number, h = w): CanvasRenderingContext2D {
    const sprite = document.createElement('canvas');
    sprite.width = Math.ceil(w * this.dpr);
    sprite.height = Math.ceil(h * this.dpr);
    const ctx = sprite.getContext('2d')!;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, sprite.width / 2, sprite.height / 2);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    return ctx;
  }

  private cachePieces(): void {
    const c = this.cell;
    const kinds = ['cracker', 'star', 'row', 'col'] as const;
    const colors = [this.theme.red, this.theme.star, this.theme.row, this.theme.col];
    for (let k = 0; k < kinds.length; k++) {
      const kind = kinds[k]!;
      const col = colors[k]!;
      const sprites = [];
      for (let state = 0; state < 4; state++) {
        const ctx = this.spriteContext(c * 1.2);
        ctx.globalAlpha = state >= 2 ? 0.78 : 1;
        const glow = state % 2 === 1;
        if (kind === 'cracker') this.artCracker(ctx, col, glow);
        else if (kind === 'star') this.artStar(ctx, col, glow);
        else {
          if (kind === 'col') ctx.rotate(Math.PI / 2);
          this.artRocket(ctx, col, glow);
        }
        sprites.push(ctx.canvas);
      }
      this.pieceSprites.set(kind, sprites);
    }

    const spark = this.spriteContext(c * 0.28);
    const halo = spark.createRadialGradient(0, 0, 0, 0, 0, c * 0.14);
    // Brick ember with a gold rim.
    halo.addColorStop(0, this.theme.red);
    halo.addColorStop(0.45, this.theme.gold + 'd9');
    halo.addColorStop(0.6, this.theme.gold + '00');
    spark.fillStyle = halo;
    spark.fillRect(-c * 0.14, -c * 0.14, c * 0.28, c * 0.28);
    this.spark = spark.canvas;

    const T = c * 0.1;
    const cap = this.spriteContext(T * 2.4, T * 2.4);
    cap.fillStyle = this.theme.cream;
    cap.strokeStyle = this.theme.ink;
    cap.lineWidth = c * 0.02;
    cap.beginPath();
    cap.moveTo(T * 0.9, 0);
    cap.lineTo(-T * 0.3, -T * 0.75);
    cap.lineTo(-T * 0.05, 0);
    cap.lineTo(-T * 0.3, T * 0.75);
    cap.closePath();
    cap.stroke();
    cap.fill();
    this.rocketCap = cap.canvas;
  }

  private shade(hex: string, f: number): string {
    const n = parseInt(hex.slice(1), 16);
    const m = (v: number): number => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f);
    return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`;
  }

  /** Chunky printed sticker: an off-register ink shadow, then a thick dark outline around a flat fill. */
  private ink(ctx: CanvasRenderingContext2D, col: string, path?: () => void): void {
    const c = this.cell;
    if (path) {
      ctx.save();
      ctx.translate(c * 0.04, c * 0.05);
      path();
      ctx.fillStyle = ctx.strokeStyle = 'rgba(50,36,31,0.3)';
      ctx.lineWidth = c * 0.065;
      ctx.stroke();
      ctx.fill();
      ctx.restore();
      path();
    }
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = c * 0.065;
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.fill();
  }

  /** Fat paper firecracker lying on its side: a wrapped cylinder with a lit end face and a cream band with a square mark (its blast is a square). */
  private artCracker(ctx: CanvasRenderingContext2D, col: string, glow: boolean): void {
    const c = this.cell;
    const w = c * 0.8;
    const h = c * 0.48;
    const oy = c * 0.06;
    const rx = c * 0.09;
    const top = oy - h / 2;
    const bot = oy + h / 2;
    const body = glow ? this.shade(col, 0.35) : col;
    const path = (): void => {
      ctx.beginPath();
      ctx.moveTo(-w / 2 + rx, top);
      ctx.lineTo(w / 2 - rx, top);
      ctx.ellipse(w / 2 - rx, oy, rx, h / 2, 0, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(-w / 2 + rx, bot);
      ctx.ellipse(-w / 2 + rx, oy, rx, h / 2, 0, Math.PI / 2, (3 * Math.PI) / 2);
      ctx.closePath();
    };
    this.ink(ctx, body, path);
    ctx.save();
    path();
    ctx.clip();
    ctx.fillStyle = this.shade(col, -0.16);
    for (let k = -5; k <= 5; k++) {
      const x0 = k * c * 0.15;
      ctx.beginPath();
      ctx.moveTo(x0, top - c * 0.05);
      ctx.lineTo(x0 + c * 0.065, top - c * 0.05);
      ctx.lineTo(x0 - c * 0.105, bot + c * 0.05);
      ctx.lineTo(x0 - c * 0.17, bot + c * 0.05);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillRect(-w / 2, top + h * 0.13, w, h * 0.12);
    ctx.fillStyle = 'rgba(40,20,15,0.24)';
    ctx.fillRect(-w / 2, oy + h * 0.22, w, h * 0.3);
    // cream band round the middle
    const bw = c * 0.26;
    ctx.fillStyle = this.theme.cream;
    ctx.fillRect(-bw / 2, top, bw, h);
    ctx.fillStyle = 'rgba(40,20,15,0.12)';
    ctx.fillRect(-bw / 2, oy + h * 0.22, bw, h * 0.3);
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = c * 0.03;
    ctx.beginPath();
    ctx.moveTo(-bw / 2, top);
    ctx.lineTo(-bw / 2, bot);
    ctx.moveTo(bw / 2, top);
    ctx.lineTo(bw / 2, bot);
    ctx.stroke();
    ctx.restore();
    const m = c * 0.13;
    ctx.fillStyle = this.shade(col, -0.15);
    ctx.fillRect(-m / 2, oy - m / 2, m, m);
    // end face: rolled paper, a lighter disc with a dark core
    ctx.fillStyle = this.shade(col, 0.45);
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = c * 0.035;
    ctx.beginPath();
    ctx.ellipse(w / 2 - rx, oy, rx, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = this.shade(col, -0.1);
    ctx.lineWidth = c * 0.02;
    ctx.beginPath();
    ctx.ellipse(w / 2 - rx, oy, rx * 0.5, h * 0.26, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawFuse(now: number, i: number): void {
    const { ctx, cell: c } = this;
    const cy0 = c * 0.06 - c * 0.26;
    const sway = this.reduced ? 0 : Math.sin(now / 280 + i) * c * 0.025;
    const fx = c * 0.17 + sway;
    const fy = cy0 - c * 0.13;
    ctx.strokeStyle = '#917b66';
    ctx.lineWidth = c * 0.035;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, cy0);
    ctx.bezierCurveTo(0, cy0 - c * 0.1, c * 0.1, cy0 - c * 0.02, fx, fy);
    ctx.stroke();
    // spark: soft halo + thin rays
    const fl = this.reduced ? 0.8 : 0.6 + 0.4 * Math.sin(now / 45 + i * 2);
    const flicker = 0.8 + 0.4 * fl;
    const sr = c * 0.1 * flicker;
    const size = (this.spark.width / this.dpr) * flicker;
    ctx.drawImage(this.spark, fx - size / 2, fy - size / 2, size, size);
    ctx.strokeStyle = this.theme.gold;
    ctx.lineWidth = c * 0.014;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 4 + (this.reduced ? 0 : now / 400);
      ctx.moveTo(fx - Math.cos(a) * sr, fy - Math.sin(a) * sr);
      ctx.lineTo(fx + Math.cos(a) * sr, fy + Math.sin(a) * sr);
    }
    ctx.stroke();
  }

  /** Four folded gold rays point along the blast axes, with a cream spark at their intersection. */
  private artStar(ctx: CanvasRenderingContext2D, col: string, glow: boolean): void {
    const c = this.cell;
    const pt = (a: number, d: number): [number, number] => [Math.cos(a) * d, Math.sin(a) * d];
    const starPath = (R: number, r: number): void => {
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 - Math.PI / 2;
        const [tx, ty] = pt(a, R);
        const [nx, ny] = pt(a + Math.PI / 4, r);
        if (k === 0) ctx.moveTo(tx, ty);
        else ctx.lineTo(tx, ty);
        ctx.lineTo(nx, ny);
      }
      ctx.closePath();
    };
    const R = c * 0.5;
    const r = c * 0.17;
    this.ink(ctx, glow ? this.shade(this.theme.gold, 0.35) : this.theme.gold, () => starPath(R, r));
    // An amber fold runs to each tip, leaving the wider half of each ray sunlit.
    ctx.fillStyle = col;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 - Math.PI / 2;
      const [tx, ty] = pt(a, R);
      const [nx, ny] = pt(a + Math.PI / 4, r);
      ctx.beginPath();
      ctx.moveTo(nx * 0.45, ny * 0.45);
      ctx.lineTo(tx, ty);
      ctx.lineTo(nx, ny);
      ctx.closePath();
      ctx.fill();
    }
    // small cream spark at the heart, turned 45 degrees
    ctx.save();
    ctx.rotate(Math.PI / 4);
    starPath(c * 0.15, c * 0.06);
    ctx.fillStyle = this.theme.cream;
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = c * 0.03;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  /** Fat double-ended rocket lying along its blast line: dark nose cones, big fins, a ringed cream porthole. */
  private artRocket(ctx: CanvasRenderingContext2D, col: string, glow: boolean): void {
    const c = this.cell;
    const L = c * 0.5;
    const T = c * 0.18;
    const N = T * 1.5;
    const finPath = (sy: number): void => {
      ctx.beginPath();
      ctx.moveTo(-T * 1.15, sy * T * 0.5);
      ctx.quadraticCurveTo(-T * 0.3, sy * T * 1.3, T * 0.2, sy * T * 1.85);
      ctx.lineTo(T * 1.0, sy * T * 0.5);
      ctx.closePath();
    };
    for (const sy of [-1, 1]) this.ink(ctx, this.shade(col, -0.35), () => finPath(sy));
    const body = (): void => {
      ctx.beginPath();
      ctx.moveTo(-L, 0);
      ctx.quadraticCurveTo(-L + N * 0.35, -T, -L + N, -T);
      ctx.lineTo(L - N, -T);
      ctx.quadraticCurveTo(L - N * 0.35, -T, L, 0);
      ctx.quadraticCurveTo(L - N * 0.35, T, L - N, T);
      ctx.lineTo(-L + N, T);
      ctx.quadraticCurveTo(-L + N * 0.35, T, -L, 0);
      ctx.closePath();
    };
    this.ink(ctx, glow ? this.shade(col, 0.4) : col, body);
    ctx.save();
    body();
    ctx.clip();
    ctx.fillStyle = this.shade(col, -0.25);
    ctx.fillRect(-L, T * 0.25, 2 * L, T);
    // dark nose cones split off by a cream band
    ctx.fillStyle = this.shade(col, -0.5);
    ctx.fillRect(-L, -T, N * 0.6, 2 * T);
    ctx.fillRect(L - N * 0.6, -T, N * 0.6, 2 * T);
    ctx.fillStyle = this.theme.cream;
    ctx.fillRect(-L + N * 0.6, -T, c * 0.05, 2 * T);
    ctx.fillRect(L - N * 0.6 - c * 0.05, -T, c * 0.05, 2 * T);
    ctx.fillStyle = 'rgba(40,20,15,0.16)';
    ctx.fillRect(-L, T * 0.25, 2 * L, T);
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = c * 0.03;
    ctx.beginPath();
    ctx.moveTo(-L + N * 0.6, -T);
    ctx.lineTo(-L + N * 0.6, T);
    ctx.moveTo(L - N * 0.6, -T);
    ctx.lineTo(L - N * 0.6, T);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.fillRect(-L + N, -T * 0.7, 2 * (L - N), T * 0.28);
    ctx.restore();
    ctx.fillStyle = this.theme.cream;
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = c * 0.035;
    ctx.beginPath();
    ctx.arc(0, 0, T * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fill();
    ctx.fillStyle = this.shade(col, -0.2);
    ctx.beginPath();
    ctx.arc(0, 0, T * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Cream chevrons off both ends of a rocket, nudging outward along its line. */
  private drawRocketCaps(horiz: boolean, now: number, i: number): void {
    const { ctx, cell: c, rocketCap: cap } = this;
    const nudge = this.reduced ? 0 : (1 + Math.sin(now / 260 + i)) * c * 0.012;
    const w = cap.width / this.dpr;
    const h = cap.height / this.dpr;
    const x = c * 0.55 + nudge - w / 2;
    ctx.save();
    if (!horiz) ctx.rotate(Math.PI / 2);
    ctx.drawImage(cap, x, -h / 2, w, h);
    ctx.scale(-1, 1);
    ctx.drawImage(cap, x, -h / 2, w, h);
    ctx.restore();
  }
}
