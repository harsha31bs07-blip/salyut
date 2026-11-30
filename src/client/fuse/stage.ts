// Canvas stage for Fuse: draws the board, runs a match as timed waves, and owns the effects.
// Rules come from the shared engine; this file only animates what run() says.

import { blastCells, edges, run, type Board, type Piece } from '../../shared/fuse/index';
import { playFizzle, playSweep, playTick, playWave } from './audio';

/** Time between waves, ms. */
const WAVE_MS = 115;

interface Theme {
  paper: string;
  grid: string;
  ink: string;
  red: string;
  pink: string;
  teal: string;
  gold: string;
}
const LIGHT: Theme = { paper: '#17110f', grid: '#33261f', ink: '#f3e7d3', red: '#ff5a3c', pink: '#ff5fa2', teal: '#2fd0bb', gold: '#ffc83d' };
const DARK: Theme = LIGHT;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
  size: number;
}
interface Shell {
  p: Piece;
  t0: number;
  color: string;
  /** Pieces in the blast, as cells, used for comets and streaks. */
  life: number;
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
}

export interface MatchResult {
  starts: number[];
  count: number;
  n: number;
  swept: boolean;
}

export interface StageHooks {
  onArmed(armed: number[]): void;
  onResult(r: MatchResult): void;
  /** Called when the stage is ready for the next match (after a fizzle reset). */
  onReady(): void;
}

export class Stage {
  private ctx: CanvasRenderingContext2D;
  private cell = 48;
  private dpr = 1;
  private theme: Theme = LIGHT;
  private grain: HTMLCanvasElement;
  private at: Int16Array;
  private e: number[][];
  private gone: Uint8Array;
  private hit: Uint8Array;
  private armed: number[] = [];
  private preview = -1;
  private previewUntil = 0;
  private duds: number[] = [];
  private anim: Anim | null = null;
  private particles: Particle[] = [];
  private shells: Shell[] = [];
  private scorch: HTMLCanvasElement;
  private sctx: CanvasRenderingContext2D;
  private combo = { n: 0, t: 0 };
  private shake = 0;
  private boardFlash = 0;
  private raf = 0;
  private press: { idx: number; timer: number; long: boolean } | null = null;
  private dead = false;
  reduced = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private board: Board,
    private hooks: StageHooks,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.at = new Int16Array(board.w * board.h);
    this.e = edges(board);
    this.gone = new Uint8Array(board.pieces.length);
    this.hit = new Uint8Array(board.pieces.length);
    this.grain = this.makeGrain();
    this.scorch = document.createElement('canvas');
    this.sctx = this.scorch.getContext('2d')!;
    this.index();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    this.theme = mq.matches ? DARK : LIGHT;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancel);
    canvas.addEventListener('pointerleave', this.cancel);
    canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointercancel', this.cancel);
    this.canvas.removeEventListener('pointerleave', this.cancel);
  }

  /** Fit the canvas to a CSS width. */
  resize(width: number): void {
    this.cell = Math.floor(width / this.board.w);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.cell * this.board.w;
    const h = this.cell * this.board.h;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.scorch.width = this.canvas.width;
    this.scorch.height = this.canvas.height;
    this.sctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  get busy(): boolean {
    return this.anim !== null;
  }

  /** Fresh board for a new match (also used for practice). */
  reset(): void {
    this.gone.fill(0);
    this.hit.fill(0);
    this.armed = [];
    this.duds = [];
    this.sctx.clearRect(0, 0, this.scorch.width, this.scorch.height);
    this.combo = { n: 0, t: 0 };
    this.hooks.onArmed([]);
  }

  private index(): void {
    this.at.fill(-1);
    this.board.pieces.forEach((p, i) => (this.at[p.y * this.board.w + p.x] = i));
  }

  private makeGrain(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 420; i++) {
      g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.07)';
      g.fillRect(Math.random() * 96, Math.random() * 96, 1.5, 1.5);
    }
    return c;
  }

  // ---- input ----

  private cellAt(ev: PointerEvent): number {
    const r = this.canvas.getBoundingClientRect();
    const x = Math.floor(((ev.clientX - r.left) / r.width) * this.board.w);
    const y = Math.floor(((ev.clientY - r.top) / r.height) * this.board.h);
    if (x < 0 || y < 0 || x >= this.board.w || y >= this.board.h) return -1;
    return this.at[y * this.board.w + x]!;
  }

  private down = (ev: PointerEvent): void => {
    if (this.anim) return;
    const idx = this.cellAt(ev);
    if (idx < 0) return;
    ev.preventDefault();
    const press = { idx, long: false, timer: 0 };
    press.timer = window.setTimeout(() => {
      press.long = true;
      this.preview = idx;
      this.previewUntil = Infinity;
      playTick();
    }, 320);
    this.press = press;
  };

  private up = (): void => {
    const p = this.press;
    this.press = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (p.long) {
      this.previewUntil = performance.now() + 900;
      return;
    }
    this.tap(p.idx);
  };

  private cancel = (): void => {
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
    this.preview = -1;
  };

  private tap(idx: number): void {
    if (this.anim) return;
    this.preview = -1;
    if (this.board.sparks === 1) return this.fire([idx]);
    const k = this.armed.indexOf(idx);
    if (k >= 0) this.armed.splice(k, 1);
    else this.armed.push(idx);
    playTick();
    this.hooks.onArmed([...this.armed]);
    if (this.armed.length === this.board.sparks) this.fire([...this.armed]);
  }

  // ---- a match ----

  private fire(starts: number[]): void {
    this.gone.fill(0);
    this.hit.fill(0);
    this.duds = [];
    this.armed = [];
    const r = run(this.board, starts, this.e);
    const goneWave = this.board.pieces.map(() => Infinity);
    r.waves.forEach((w, wi) => w.forEach((i) => (goneWave[i] = wi)));
    const now = performance.now();
    this.anim = {
      starts,
      waves: r.waves,
      goneWave,
      t0: now,
      next: 0,
      end: now + (r.waves.length - 1) * WAVE_MS + 560,
      count: r.count,
      links: this.makeLinks(r.waves),
    };
  }

  private trigger(wi: number): void {
    const a = this.anim!;
    const wave = a.waves[wi]!;
    const now = performance.now();
    for (const i of wave) {
      const p = this.board.pieces[i]!;
      this.gone[i] = 1;
      this.burst(p, wi);
      this.shells.push({ p, t0: now, color: this.kindColor(p), life: p.k === 'cracker' ? 520 : 640 });
      this.stamp(p);
      for (const l of a.links) if (l.to === i && l.wave === wi) this.fuseLine(l.from, i);
      for (const j of this.e[i]!) {
        if (a.goneWave[j]! > wi + 1 && this.board.pieces[j]!.damp) this.hit[j] = 1;
      }
    }
    this.combo = { n: this.combo.n + wave.length, t: now };
    this.shake = Math.min(1, this.shake + 0.1 + wi * 0.03);
    playWave(wi, wave.length);
    navigator.vibrate?.(Math.min(35, 8 + wi * 4));
  }

  private finish(): void {
    const a = this.anim!;
    this.anim = null;
    const n = this.board.pieces.length;
    const swept = a.count === n;
    if (swept) {
      this.boardFlash = 1;
      this.confetti();
      playSweep();
      navigator.vibrate?.([30, 40, 30, 40, 60]);
    } else {
      this.duds = this.board.pieces.map((_, i) => i).filter((i) => !this.gone[i]);
      playFizzle();
    }
    this.hooks.onResult({ starts: a.starts, count: a.count, n, swept });
    if (!swept)
      setTimeout(() => {
        if (this.dead) return;
        this.reset();
        this.hooks.onReady();
      }, 1100);
  }

  // ---- effects ----

  private kindColor(p: Piece): string {
    return p.k === 'cracker' ? this.theme.red : p.k === 'star' ? this.theme.gold : this.theme.pink;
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

  /** Halftone dots in the blast area, printed into the scorch layer. Two inks, nudged apart (misregistration). */
  private stamp(p: Piece): void {
    const g = this.sctx;
    const c = this.cell;
    const cx = (p.x + 0.5) * c;
    const cy = (p.y + 0.5) * c;
    const burn = g.createRadialGradient(cx, cy, 0, cx, cy, c * 0.9);
    burn.addColorStop(0, 'rgba(0,0,0,0.55)');
    burn.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = burn;
    g.fillRect(cx - c, cy - c, c * 2, c * 2);
    const ink = this.kindColor(p);
    const step = c / 4;
    for (const [x, y] of blastCells(this.board, p)) {
      const d = Math.hypot(x - p.x, y - p.y);
      const r = Math.max(0.6, step * 0.34 * (1 - Math.min(d, 4) / 5.5));
      for (let u = 0; u < 4; u++)
        for (let v = 0; v < 4; v++) {
          if (((u + v) & 1) !== 0) continue; // checker thins the screen
          const px = x * c + (u + 0.5) * step;
          const py = y * c + (v + 0.5) * step;
          g.globalAlpha = 0.2;
          g.fillStyle = ink;
          g.beginPath();
          g.arc(px, py, r, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = 0.1;
          g.fillStyle = this.theme.ink;
          g.beginPath();
          g.arc(px + 1.5, py + 1.2, r * 0.8, 0, Math.PI * 2);
          g.fill();
        }
    }
    g.globalAlpha = 1;
  }

  /** Thin gold fuse line from the piece that lit it. */
  private fuseLine(from: number, to: number): void {
    const a = this.board.pieces[from]!;
    const b = this.board.pieces[to]!;
    const c = this.cell;
    const g = this.sctx;
    g.strokeStyle = this.theme.gold;
    g.globalAlpha = 0.55;
    g.lineWidth = 1.5;
    g.setLineDash([3, 3]);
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
    const count = this.reduced ? 5 : 12 + Math.min(wi, 8);
    const cols = [this.kindColor(p), this.theme.gold, '#fff6e0'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = c * (1.2 + Math.random() * 3.2);
      this.particles.push({
        x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s - c * 0.6, age: 0,
        life: 380 + Math.random() * 380, color: cols[i % 3]!, size: 1.4 + Math.random() * 2.4,
      });
    }
  }

  private confetti(): void {
    const w = this.cell * this.board.w;
    const cols = [this.theme.red, this.theme.pink, this.theme.teal, this.theme.gold];
    for (let i = 0; i < (this.reduced ? 20 : 90); i++)
      this.particles.push({
        x: w / 2, y: this.cell * 2, vx: (Math.random() - 0.5) * w * 1.6, vy: -this.cell * (1 + Math.random() * 5),
        age: 0, life: 900 + Math.random() * 900, color: cols[i % 4]!, size: 2.5 + Math.random() * 3.5,
      });
  }

  // ---- drawing ----

  private frame = (now: number): void => {
    if (this.dead) return;
    const dt = Math.min(48, now - (this.last || now));
    this.last = now;
    const a = this.anim;
    if (a) {
      while (a.next < a.waves.length && now - a.t0 >= a.next * WAVE_MS) this.trigger(a.next++);
      if (a.next >= a.waves.length && now >= a.end) this.finish();
    }
    if (this.previewUntil !== Infinity && this.preview >= 0 && now > this.previewUntil) this.preview = -1;
    for (const p of this.particles) {
      p.age += dt;
      p.x += (p.vx * dt) / 1000;
      p.y += (p.vy * dt) / 1000;
      p.vy += (this.cell * 9 * dt) / 1000;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    this.shells = this.shells.filter((s) => now - s.t0 < s.life);
    this.shake *= Math.pow(0.9, dt / 16);
    if (this.shake < 0.01) this.shake = 0;
    this.boardFlash *= Math.pow(0.94, dt / 16);
    if (this.boardFlash < 0.01) this.boardFlash = 0;
    this.draw(now);
    this.raf = requestAnimationFrame(this.frame);
  };
  private last = 0;

  private draw(now: number): void {
    const { ctx, cell: c, theme: t, board: b } = this;
    const W = c * b.w;
    const H = c * b.h;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = t.paper;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = ctx.createPattern(this.grain, 'repeat')!;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    if (this.shake && !this.reduced) ctx.translate((Math.random() - 0.5) * c * 0.22 * this.shake, (Math.random() - 0.5) * c * 0.22 * this.shake);

    // grid dots
    ctx.fillStyle = t.grid;
    for (let y = 0; y <= b.h; y++) for (let x = 0; x <= b.w; x++) ctx.fillRect(x * c - 1, y * c - 1, 2, 2);

    // the print: scorch and fuse lines left by the chain
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.scorch, 0, 0);
    ctx.restore();

    // long-press preview: dotted outline of the blast area
    if (this.preview >= 0) {
      const p = b.pieces[this.preview]!;
      ctx.strokeStyle = this.kindColor(p);
      ctx.globalAlpha = 0.65 + 0.25 * Math.sin(now / 120);
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      for (const [x, y] of blastCells(b, p)) ctx.strokeRect(x * c + 4, y * c + 4, c - 8, c - 8);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // pieces
    b.pieces.forEach((p, i) => {
      const cx = (p.x + 0.5) * c;
      const cy = (p.y + 0.5) * c;
      if (this.gone[i]) {
        ctx.fillStyle = this.kindColor(p);
        ctx.globalAlpha = 0.3;
        ctx.beginPath();
        ctx.arc(cx, cy, c * 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        return;
      }
      this.drawPiece(p, cx, cy, i, now);
    });

    // shells: light on dark
    ctx.globalCompositeOperation = 'lighter';
    for (const s of this.shells) this.drawShell(s, now);
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size / 2 + 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();

    // chain counter
    if (this.combo.n > 0) {
      const age = now - this.combo.t;
      const fade = this.anim ? 1 : Math.max(0, 1 - (age - 900) / 500);
      if (fade > 0) {
        const pop = 1 + 0.5 * Math.max(0, 1 - age / 160);
        ctx.save();
        ctx.translate(c * 0.35, c * 0.2);
        ctx.scale(pop, pop);
        ctx.globalAlpha = fade;
        ctx.textBaseline = 'top';
        ctx.font = `800 ${Math.round(c * 0.8)}px ui-rounded, system-ui, sans-serif`;
        ctx.fillStyle = t.ink;
        ctx.fillText(String(this.combo.n), 1.5, 1.2);
        ctx.fillStyle = t.gold;
        ctx.fillText(String(this.combo.n), 0, 0);
        ctx.restore();
      }
    }

    if (this.boardFlash) {
      ctx.globalAlpha = 0.35 * this.boardFlash;
      ctx.fillStyle = t.gold;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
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
      const flash = Math.max(0, 1 - k * 4);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, c * 1.25);
      g.addColorStop(0, `rgba(255,246,224,${0.95 * flash})`);
      g.addColorStop(0.4, s.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = flash * 0.9;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, c * 1.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = Math.max(0, 1 - k) * 0.9;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3.5 * (1 - k) + 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, c * (0.3 + ease * 1.3), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }
    // heads travel along rays; each ray is clipped to the board
    const rays: [number, number, number][] = [];
    const reach = p.k === 'star' ? 3 : 99;
    const dirs: [number, number][] =
      p.k === 'row' ? [[-1, 0], [1, 0]] : p.k === 'col' ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dx, dy] of dirs) {
      let n = 0;
      while (n < reach && p.x + dx * (n + 1) >= 0 && p.x + dx * (n + 1) < b.w && p.y + dy * (n + 1) >= 0 && p.y + dy * (n + 1) < b.h) n++;
      if (n) rays.push([dx, dy, n]);
    }
    const sp = p.k === 'star' ? ease : Math.min(1, k * 3.2);
    const fade = Math.max(0, 1 - Math.max(0, k - 0.45) / 0.55);
    for (const [dx, dy, n] of rays) {
      const len = (n + 0.45) * c * sp;
      const tail = Math.min(len, c * (p.k === 'star' ? 1.4 : 3));
      const hx = cx + dx * len;
      const hy = cy + dy * len;
      const tx = hx - dx * tail;
      const ty = hy - dy * tail;
      const g = ctx.createLinearGradient(tx, ty, hx, hy);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, s.color);
      ctx.globalAlpha = fade;
      ctx.strokeStyle = g;
      ctx.lineWidth = c * (p.k === 'star' ? 0.16 : 0.22);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillStyle = '#fff6e0';
      ctx.beginPath();
      ctx.arc(hx, hy, c * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
    const core = Math.max(0, 1 - k * 3);
    ctx.globalAlpha = core * 0.8;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(cx, cy, c * (0.25 + 0.4 * core), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  private drawPiece(p: Piece, cx: number, cy: number, i: number, now: number): void {
    const { ctx, cell: c, theme: t } = this;
    const armed = this.armed.includes(i);
    const dud = this.duds.includes(i);
    const bob = armed ? Math.sin(now / 90) * c * 0.04 : 0;
    const breathe = this.reduced || this.anim ? 1 : 1 + 0.035 * Math.sin(now / 520 + i * 1.7);
    const col = this.kindColor(p);
    const base = p.damp ? (this.hit[i] ? 1 : 0.62) : 1;
    ctx.save();
    ctx.translate(cx, cy + bob);
    ctx.scale(breathe, breathe);
    ctx.lineWidth = 2;
    const trace = (): void => {
      ctx.beginPath();
      if (p.k === 'cracker') {
        ctx.arc(0, c * 0.03, c * 0.3, 0, Math.PI * 2);
      } else if (p.k === 'star') {
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4 - Math.PI / 2;
          const r = k % 2 ? c * 0.15 : c * 0.4;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
      } else {
        const L = c * 0.42;
        const T = c * 0.15;
        if (p.k === 'row') ctx.rect(-L, -T, 2 * L, 2 * T);
        else ctx.rect(-T, -L, 2 * T, 2 * L);
      }
    };
    // glow, then the fill
    ctx.globalAlpha = base;
    ctx.shadowColor = col;
    ctx.shadowBlur = c * 0.35;
    ctx.fillStyle = col;
    trace();
    ctx.fill();
    ctx.shadowBlur = 0;
    // second ink, nudged: misregistration
    ctx.strokeStyle = t.ink;
    ctx.globalAlpha = base * 0.85;
    ctx.save();
    ctx.translate(1.4, 1.1);
    trace();
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = base;
    if (p.k === 'cracker') {
      ctx.strokeStyle = t.ink;
      ctx.beginPath(); // fuse
      ctx.moveTo(c * 0.1, -c * 0.24);
      ctx.quadraticCurveTo(c * 0.2, -c * 0.4, c * 0.32, -c * 0.34);
      ctx.stroke();
      const flick = 0.6 + 0.4 * Math.sin(now / 55 + i);
      ctx.fillStyle = '#fff6e0';
      ctx.shadowColor = t.gold;
      ctx.shadowBlur = c * 0.3 * flick;
      ctx.beginPath();
      ctx.arc(c * 0.33, -c * 0.35, c * 0.06 * (0.7 + 0.5 * flick), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    } else if (p.k === 'row' || p.k === 'col') {
      const horiz = p.k === 'row';
      const L = c * 0.42;
      const T = c * 0.15;
      ctx.fillStyle = t.ink;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        if (horiz) {
          ctx.moveTo(s * (L + T * 0.8), 0);
          ctx.lineTo(s * (L - T * 0.7), -T * 1.1);
          ctx.lineTo(s * (L - T * 0.7), T * 1.1);
        } else {
          ctx.moveTo(0, s * (L + T * 0.8));
          ctx.lineTo(-T * 1.1, s * (L - T * 0.7));
          ctx.lineTo(T * 1.1, s * (L - T * 0.7));
        }
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    if (p.damp) {
      ctx.strokeStyle = this.hit[i] ? t.gold : t.ink;
      ctx.lineWidth = 2;
      ctx.setLineDash(this.hit[i] ? [] : [4, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, c * 0.46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (armed || dud) {
      ctx.strokeStyle = armed ? t.gold : t.red;
      ctx.lineWidth = 3;
      ctx.setLineDash(dud ? [3, 4] : []);
      ctx.beginPath();
      ctx.arc(0, 0, c * 0.48, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
