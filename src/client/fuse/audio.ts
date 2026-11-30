// Tiny WebAudio voice: each wave of a chain plays the next pentatonic step, so the cascade is a melody.

let ac: AudioContext | null = null;
let muted = false;

const SCALE = [0, 2, 4, 7, 9];
const freq = (step: number) => 261.63 * 2 ** ((SCALE[step % 5]! + 12 * Math.floor(step / 5)) / 12);

/** Call from a user gesture (first tap). */
export function unlockAudio(): void {
  try {
    ac ??= new AudioContext();
    void ac.resume();
  } catch {
    ac = null;
  }
}

export const setMuted = (m: boolean): void => {
  muted = m;
};
export const isMuted = (): boolean => muted;

function tone(f: number, at: number, dur: number, gain: number, type: OscillatorType = 'triangle', slideTo?: number): void {
  if (!ac || muted) return;
  const t = ac.currentTime + at;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** One wave going off: `size` pieces stack up to three scale steps. */
export function playWave(wave: number, size: number): void {
  const base = 3 + Math.min(wave, 14);
  for (let k = 0; k < Math.min(size, 3); k++) tone(freq(base + k * 2), k * 0.012, 0.32, 0.16 / (1 + k * 0.5));
  tone(110, 0, 0.09, 0.09, 'sine', 50);
}

export function playSweep(): void {
  [10, 12, 14, 16, 19].forEach((s, i) => tone(freq(s), i * 0.075, 0.5, 0.15));
  tone(freq(5), 0, 0.9, 0.1, 'sine');
}

export function playFizzle(): void {
  tone(180, 0, 0.35, 0.12, 'sine', 70);
}

export function playTick(): void {
  tone(freq(12), 0, 0.07, 0.05, 'sine');
}
