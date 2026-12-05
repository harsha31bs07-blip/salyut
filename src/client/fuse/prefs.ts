// Player comfort settings, kept in localStorage. Reduce motion defaults to the OS setting.

export interface Prefs {
  motion: boolean;
  flash: boolean;
}

const KEYS = { motion: 'fuse.reduceMotion', flash: 'fuse.reduceFlash' } as const;

const read = (k: keyof Prefs, dflt: boolean): boolean => {
  try {
    const v = localStorage.getItem(KEYS[k]);
    return v === null ? dflt : v === '1';
  } catch {
    return dflt;
  }
};

/** true = reduce. */
export const getPrefs = (): Prefs => ({
  motion: read('motion', typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches),
  flash: read('flash', false),
});

export const setPref = (k: keyof Prefs, v: boolean): void => {
  try {
    localStorage.setItem(KEYS[k], v ? '1' : '0');
  } catch {
    /* storage blocked: lasts for this session only */
  }
};

const GUIDE_KEY = 'fuse.finishedOnce';

/** A player who has never finished a day gets the piece guide open. */
export const isNewPlayer = (): boolean => {
  try {
    return localStorage.getItem(GUIDE_KEY) === null;
  } catch {
    return true; // unknown: show the guide
  }
};

export const markFinished = (): void => {
  try {
    localStorage.setItem(GUIDE_KEY, '1');
  } catch {
    /* storage blocked */
  }
};
