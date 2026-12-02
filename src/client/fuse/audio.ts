// Fuse sound: each wave plays the next pentatonic step (the cascade is a melody that climbs), and each shell type adds
// a layer: soft sine booms and generated glitter for bursts, ZzFX for whistle, thud and damp fizz. Everything goes through one
// bus: voice cap -> compressor -> out, with a short generated reverb send. Nothing is created before the first tap.

let ac: AudioContext | null = null;
let bus: GainNode | null = null;
let verb: GainNode | null = null;
let muted = false;
let resumeOnVisible = false;
let voices = 0;
const MAX_VOICES = 14;
const fx: Partial<Record<Fx | 'glitter' | 'sparkle', AudioBuffer[]>> = {};

document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  if (document.hidden) {
    resumeOnVisible = ac.state === 'running';
    void ac.suspend().catch(() => undefined);
  } else {
    if (resumeOnVisible && !muted) void ac.resume().catch(() => undefined);
    resumeOnVisible = false;
  }
});

type Fx = 'whistle' | 'fizz' | 'thud';

// ZzFX params (volume, randomness, frequency, attack, sustain, release, shape, shapeCurve, slide, deltaSlide,
// pitchJump, pitchJumpTime, repeatTime, noise, modulation, bitCrush, delay, sustainVolume, decay, tremolo, filter).
// Tune by ear at https://killedbyapixel.github.io/ZzFX/ and paste here.
const _ = undefined;
const FX: Record<Fx, (number | undefined)[]> = {
  whistle: [0.35, 0.05, 900, 0.02, 0.12, 0.12, 0, 1, 18, _, _, _, _, _, _, _, _, 0.7],
  fizz: [0.4, 0.1, 300, _, 0.08, 0.22, 4, _, _, _, _, _, _, 8, _, _, _, 0.6],
  thud: [0.7, 0.05, 60, _, 0.02, 0.18, 0, 2, -3],
};

let mutedLoaded = false;
function loadMuted(): void {
  if (mutedLoaded) return;
  mutedLoaded = true;
  try {
    muted = localStorage.getItem('fuse.muted') === '1';
  } catch {
    /* storage blocked: default on */
  }
}

/** Call from a user gesture (first tap). */
export function unlockAudio(): void {
  if (document.hidden) return;
  loadMuted();
  try {
    if (!ac) {
      ac = new AudioContext();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.006;
      comp.release.value = 0.28;
      comp.connect(ac.destination);
      bus = ac.createGain();
      bus.gain.value = 0.7;
      bus.connect(comp);
      // short room: decaying stereo noise
      const len = Math.floor(ac.sampleRate * 1.1);
      const ir = ac.createBuffer(2, len, ac.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const e = 1 - i / len;
          d[i] = (Math.random() * 2 - 1) * e * e * e;
        }
      }
      const conv = ac.createConvolver();
      conv.buffer = ir;
      verb = ac.createGain();
      verb.gain.value = 0.22;
      verb.connect(conv).connect(comp);
      void loadFx();
    }
    void ac.resume();
    queueGlitter();
  } catch {
    ac = null;
  }
}

let glitterPending = false;
function queueGlitter(): void {
  if (!ac || muted || glitterPending || fx.glitter?.length === 3) return;
  glitterPending = true;
  setTimeout(() => {
    glitterPending = false;
    const a = ac;
    if (!a || muted) return;
    try {
      // Fill sparkle first so the early waves can use it.
      const sparkle = (fx.sparkle?.length ?? 0) < 3;
      const key = sparkle ? 'sparkle' : 'glitter';
      const seed = (fx[key]?.length ?? 0) + (sparkle ? 3 : 0);
      const [l, r] = sparkle ? glitter(a.sampleRate, seed, 0.55, 14) : glitter(a.sampleRate, seed);
      const b = a.createBuffer(2, l.length, a.sampleRate);
      b.getChannelData(0).set(l);
      b.getChannelData(1).set(r);
      (fx[key] ??= []).push(b);
    } catch {
      return;
    }
    queueGlitter();
  }, 0);
}

async function loadFx(): Promise<void> {
  try {
    const { ZZFX } = await import('zzfx');
    void ZZFX.audioContext.close(); // ZzFX makes its own context on import; we only use its sample builder
    const a = ac;
    if (!a) return;
    for (const k of Object.keys(FX) as Fx[]) {
      fx[k] = [0, 1, 2].map(() => {
        const s = ZZFX.buildSamples(...FX[k]);
        const b = a.createBuffer(1, s.length, ZZFX.sampleRate);
        b.getChannelData(0).set(s);
        return b;
      });
    }
  } catch {
    /* no layers: the melody still plays */
  }
}

export const setMuted = (m: boolean): void => {
  muted = m;
  queueGlitter();
  try {
    localStorage.setItem('fuse.muted', m ? '1' : '0');
  } catch {
    /* ignore */
  }
};
export const isMuted = (): boolean => {
  loadMuted();
  return muted;
};

const SCALE = [0, 2, 4, 7, 9];
const freq = (step: number) => 261.63 * 2 ** ((SCALE[step % 5]! + 12 * Math.floor(step / 5)) / 12);

function claim(dur: number): boolean {
  if (!ac || !bus || muted || document.hidden || voices >= MAX_VOICES) return false;
  voices++;
  setTimeout(() => voices--, dur * 1000 + 30);
  return true;
}

function out(g: GainNode, wet: number): void {
  g.connect(bus!);
  if (wet && verb) {
    const s = ac!.createGain();
    s.gain.value = wet;
    g.connect(s).connect(verb);
  }
}

function tone(f: number, at: number, dur: number, gain: number, type: OscillatorType = 'triangle', slideTo?: number, wet = 0.5): void {
  if (!claim(at + dur)) return;
  const t = ac!.currentTime + at;
  const o = ac!.createOscillator();
  const g = ac!.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.014);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  out(g, wet);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function layer(k: Fx | 'glitter' | 'sparkle', gain: number, rate = 1, at = 0, wet = 0.35): void {
  const bufs = fx[k];
  if (!bufs?.length) return;
  const b = bufs[Math.floor(Math.random() * bufs.length)]!;
  if (!claim(at + b.duration / rate)) return;
  const s = ac!.createBufferSource();
  s.buffer = b;
  s.playbackRate.value = rate;
  const g = ac!.createGain();
  const t = ac!.currentTime + at;
  const end = t + b.duration / rate;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.004);
  g.gain.setValueAtTime(gain, Math.max(t + 0.004, end - 0.03));
  g.gain.linearRampToValueAtTime(0, end);
  s.connect(g);
  out(g, wet);
  s.start(t);
}

export type ShellKind = 'cracker' | 'star' | 'row' | 'col';

/** One wave going off. The melody climbs with the wave index (and speeds up a little: rate rises too). */
export function playWave(wave: number, kinds: ShellKind[]): void {
  const base = 3 + Math.min(wave, 14);
  const n = Math.min(kinds.length, 3);
  for (let k = 0; k < n; k++) tone(freq(base + k * 2), k * 0.012, 0.32, 0.14 / (1 + k * 0.5));
  const rate = 1 + Math.min(wave, 12) * 0.03;
  if (kinds.includes('cracker')) {
    tone(105 * rate, 0, 0.32, 0.16, 'sine', 48, 0.4);
    layer('sparkle', 0.22, rate * 1.05, 0.02, 0.5);
  } else layer('thud', 0.6, rate);
  if (kinds.includes('star')) layer('sparkle', 0.4, rate, 0.03);
  if (kinds.includes('row') || kinds.includes('col')) layer('whistle', 0.4, rate);
}

/** A damp piece took its first hit. */
export function playFizz(): void {
  layer('fizz', 0.5, 0.9 + Math.random() * 0.2);
}

export function playSweep(): void {
  [10, 12, 14, 16, 19].forEach((s, i) => tone(freq(s), i * 0.07, 0.9, 0.11));
  tone(freq(5), 0, 1.4, 0.1, 'sine', undefined, 0.8);
  tone(freq(7), 0.05, 1.4, 0.07, 'sine', undefined, 0.8);
  layer('glitter', 0.5, 1, 0.22, 0.6);
}

/** Finale shells bursting over the board. */
export function playBurst(i: number): void {
  tone(120 - i * 8, 0, 0.45, 0.13, 'sine', 50, 0.6);
  if (i % 2 === 0) layer('glitter', 0.3, 1.1 + i * 0.05, 0.05, 0.6);
  else layer('sparkle', 0.3, 1.15, 0.04, 0.6);
}

export function playStamp(): void {
  tone(90, 0, 0.28, 0.16, 'sine', 48, 0.3);
  layer('thud', 0.38, 0.85);
}

export function playFizzle(): void {
  tone(180, 0, 0.35, 0.1, 'sine', 70);
  layer('fizz', 0.35, 0.7);
}

export function playRewind(): void {
  tone(freq(14), 0, 0.5, 0.05, 'sine', freq(4), 0.6);
}

export function playTick(): void {
  tone(freq(12), 0, 0.07, 0.05, 'sine');
}

/**
 * Falling-glitter tail for the finale: soft high pentatonic pings (sine + a quiet octave), dense at first and thinning
 * out, panned across the stereo field. Pure math so it can be rendered offline to check by eye (spectrogram).
 */
export function glitter(rate: number, seed = 0, dur = 1.6, n = 46): [Float32Array, Float32Array] {
  const len = Math.floor(rate * dur);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  let x = 0x9e3779b9 ^ (seed * 7919);
  const rnd = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let k = 0; k < n; k++) {
    const t0 = rnd() ** 1.7 * dur * 0.75;
    const f = freq(14 + Math.floor(rnd() * 8));
    const amp = 0.16 * (1 - t0 / dur) ** 1.2 * (0.6 + rnd() * 0.4);
    const tau = 0.05 + rnd() * 0.09;
    const pan = rnd();
    const s0 = Math.floor(t0 * rate);
    const s1 = Math.min(len, s0 + Math.floor(tau * 6 * rate));
    // sin(n*w) and exp(-t/tau) by recurrence: same signal as Math.sin/Math.exp per sample, several times cheaper
    const w = (2 * Math.PI * f) / rate;
    const k1 = 2 * Math.cos(w);
    const k2 = 2 * Math.cos(2 * w);
    let a1 = 0;
    let b1 = -Math.sin(w);
    let a2 = 0;
    let b2 = -Math.sin(2 * w);
    let env = amp;
    const decay = Math.exp(-1 / (tau * rate));
    const attack = rate * 0.003;
    for (let i = s0; i < s1; i++) {
      const n = i - s0;
      const v = (n < attack ? env * (n / attack) : env) * (a1 + 0.25 * a2);
      L[i] = L[i]! + v * (1 - pan);
      R[i] = R[i]! + v * pan;
      const n1 = k1 * a1 - b1;
      b1 = a1;
      a1 = n1;
      const n2 = k2 * a2 - b2;
      b2 = a2;
      a2 = n2;
      env *= decay;
    }
  }
  const fade = Math.floor(rate * 0.05);
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    L[len - 1 - i] = L[len - 1 - i]! * g;
    R[len - 1 - i] = R[len - 1 - i]! * g;
  }
  return [L, R];
}
