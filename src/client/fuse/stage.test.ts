import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_BOARD, DEMO_SCRIPT } from './demo';
import { Stage } from './stage';

const onFire = vi.fn();
const onResult = vi.fn();
const resetTransform = vi.fn();
const scheme = { matches: false };
let canvas: HTMLCanvasElement;
let stage: Stage;
let frame: FrameRequestCallback;
let time: number;

const step = (frames = 1) => {
  for (let i = 0; i < frames; i++) frame((time += 48));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => scheme);
  vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => {
    frame = next;
    return 1;
  });
  const noop = () => undefined;
  const gradient = () => ({ addColorStop: noop });
  const context = new Proxy({ resetTransform, createRadialGradient: gradient, createLinearGradient: gradient }, {
    get: (target, key) => Reflect.get(target, key) ?? noop,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  time = 0;
  canvas = document.createElement('canvas');
  stage = new Stage(canvas, DEMO_BOARD, { onArmed: noop, onFire, onResult, onReady: noop });
  stage.resize(DEMO_BOARD.w * 20);
});

afterEach(() => {
  stage.destroy();
  scheme.matches = false;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Stage', () => {
  it.each(['cracker', 'star', 'row', 'col'] as const)('renders a %s guide icon as PNG data', (kind) => {
    // jsdom has no canvas encoder, so stand in for its toDataURL implementation; the mock context needs a real canvas.
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,');
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (this: HTMLCanvasElement) {
      const noop = () => ({ addColorStop: () => undefined });
      return new Proxy({ canvas: this }, { get: (t, k) => Reflect.get(t, k) ?? noop }) as unknown as CanvasRenderingContext2D;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);
    expect(Stage.pieceIcon(kind, 28)).toMatch(/^data:image\/png/);
  });

  it('ignores a locked tap and fires an unlocked tap before the result', () => {
    const [idx] = DEMO_SCRIPT[0]!;
    const piece = DEMO_BOARD.pieces[idx!]!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, DEMO_BOARD.w * 20, DEMO_BOARD.h * 20));
    const tap = () => {
      canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: piece.x * 20 + 10, clientY: piece.y * 20 + 10 }));
      canvas.dispatchEvent(new MouseEvent('pointerup'));
    };

    stage.locked = true;
    tap();
    expect(stage.busy).toBe(false);
    expect(onFire).not.toHaveBeenCalled();

    stage.locked = false;
    tap();
    expect(stage.busy).toBe(true);
    expect(onFire).toHaveBeenCalledExactlyOnceWith([idx]);
    expect(onResult).not.toHaveBeenCalled();
  });

  it('a press that travels (a scroll) never fires; a still tap still does', () => {
    const [idx] = DEMO_SCRIPT[0]!;
    const piece = DEMO_BOARD.pieces[idx!]!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, DEMO_BOARD.w * 20, DEMO_BOARD.h * 20));
    const x = piece.x * 20 + 10;
    const y = piece.y * 20 + 10;
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: x, clientY: y }));
    canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y + 30 }));
    canvas.dispatchEvent(new MouseEvent('pointerup'));
    expect(onFire).not.toHaveBeenCalled();
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: x, clientY: y }));
    canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: x + 3, clientY: y + 2 })); // jitter
    canvas.dispatchEvent(new MouseEvent('pointerup'));
    expect(onFire).toHaveBeenCalledExactlyOnceWith([idx]);
  });

  it('a right click never spends a match; a left click does', () => {
    const [idx] = DEMO_SCRIPT[0]!;
    const piece = DEMO_BOARD.pieces[idx!]!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, DEMO_BOARD.w * 20, DEMO_BOARD.h * 20));
    const click = (button: number) => {
      for (const type of ['pointerdown', 'pointerup']) {
        const e = new MouseEvent(type, { clientX: piece.x * 20 + 10, clientY: piece.y * 20 + 10, button });
        Object.defineProperty(e, 'pointerType', { value: 'mouse' });
        canvas.dispatchEvent(e);
      }
    };
    click(2);
    expect(onFire).not.toHaveBeenCalled();
    click(0);
    expect(onFire).toHaveBeenCalledExactlyOnceWith([idx]);
  });

  it('a second finger is ignored: lifting it neither fires nor steals the first press', () => {
    const [ia, ib] = [DEMO_SCRIPT[0]![0]!, DEMO_BOARD.pieces.findIndex((_, i) => i !== DEMO_SCRIPT[0]![0])];
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, DEMO_BOARD.w * 20, DEMO_BOARD.h * 20));
    const ev = (type: string, i: number, pointerId: number) => {
      const p = DEMO_BOARD.pieces[i]!;
      const e = new MouseEvent(type, { clientX: p.x * 20 + 10, clientY: p.y * 20 + 10 });
      Object.defineProperty(e, 'pointerId', { value: pointerId });
      canvas.dispatchEvent(e);
    };
    ev('pointerdown', ia, 1);
    ev('pointerdown', ib, 2);
    ev('pointerup', ib, 2);
    expect(onFire).not.toHaveBeenCalled();
    ev('pointerup', ia, 1);
    expect(onFire).toHaveBeenCalledExactlyOnceWith([ia]);
  });

  it.each([0, 1300])('clears the rewind when reset %i ms after the miss', (delay) => {
    stage.play(DEMO_SCRIPT[0]!);
    step(50);
    expect(onFire).not.toHaveBeenCalled();
    expect(onResult).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(delay);
    expect(stage.busy).toBe(true);

    stage.reset();
    expect(stage.busy).toBe(false);
    vi.advanceTimersByTime(1300);
    expect(stage.busy).toBe(false);
  });

  it('redraws an idle reduced-motion board only on changes', () => {
    stage.reduced = true;
    step(5);
    expect(resetTransform).toHaveBeenCalledTimes(1);
    stage.resize(DEMO_BOARD.w * 24);
    step(5);
    expect(resetTransform).toHaveBeenCalledTimes(2);
    stage.showHeat([1]);
    step(5);
    expect(resetTransform).toHaveBeenCalledTimes(3);
    stage.showHeat(null);
    step(5);
    expect(resetTransform).toHaveBeenCalledTimes(4);
    stage.reset();
    step(5);
    expect(resetTransform).toHaveBeenCalledTimes(5);
    scheme.matches = true;
    step(5);
    expect(resetTransform).toHaveBeenCalledTimes(6);
    stage.reduced = false;
    step();
    stage.reduced = true;
    step(5);
    expect(resetTransform).toHaveBeenCalledTimes(8);
  });
});
