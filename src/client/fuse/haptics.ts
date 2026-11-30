// Haptics through web-haptics (iOS switch trick + Android vibrate). Causal and sparing: created on the first tap,
// light ticks rate-capped, never on load.

import { WebHaptics } from 'web-haptics';

let h: WebHaptics | null = null;
let lastLight = 0;
let off = false;

export function unlockHaptics(): void {
  if (h || !WebHaptics.isSupported) return;
  try {
    h = new WebHaptics();
  } catch {
    h = null;
  }
}

export const setHapticsOff = (v: boolean): void => {
  off = v;
};

function go(p: string): void {
  if (!h || off) return;
  void h.trigger(p).catch(() => undefined);
}

/** A wave went off; at most one tick every 70 ms. */
export function hapticWave(): void {
  const now = performance.now();
  if (now - lastLight < 70) return;
  lastLight = now;
  go('light');
}
export const hapticBang = (): void => go('heavy');
export const hapticSweep = (): void => go('success');
export const hapticFizzle = (): void => go('nudge');
export const hapticTap = (): void => go('selection');
