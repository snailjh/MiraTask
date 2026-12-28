import { t as tr } from './i18n.ts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const SPLIT = 'mira.split';
const HALF = 50;

/** Which side is pushed away, so that the other one has the whole width. */
export type Pushed = 'left' | 'right' | null;

/** Kept for next time under `key`. The element around the splitter needs it as `data-pushed`. */
export function usePushed(key: string) {
  const [pushed, setPushed] = useState(() => localStorage.getItem(key) as Pushed);
  useEffect(() => {
    if (pushed) localStorage.setItem(key, pushed);
    else localStorage.removeItem(key);
  }, [key, pushed]);
  return [pushed, setPushed] as const;
}

const PUSH = 12; // px that a line has to be moved before its side goes away
const SLIDE_TIME = 500; // ms that the strip takes to go to an end, or to come back, as in the stylesheet

/**
 * The strip between the board and the right side. Its middle moves it; the place is a share of the width, kept for next
 * time. The lines along it push away the side that they border on. Then the other line blinks, and brings it back.
 */
export function Splitter({ pushed, onPush, names, kept = SPLIT, home = HALF }: {
  pushed: Pushed;
  onPush: (pushed: Pushed) => void;
  names: { left: string; right: string };
  /** Where its place is kept, for screens that start elsewhere than boards do. */
  kept?: string;
  /** Where it starts, and goes back to: a share of the width, which the stylesheet holds to what the left needs at least. */
  home?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** How far from the middle of the strip it was taken hold of. */
  const grip = useRef(0);
  /** Where the pointer went down. */
  const start = useRef(0);
  /** Whether a line was moved inwards, and the strip with it. */
  const wasMoved = useRef(false);

  // The stylesheet keeps both sides usable, so this may differ from what was asked for.
  const current = () => {
    const el = ref.current!;
    return ((el.offsetLeft + el.offsetWidth / 2) / el.parentElement!.clientWidth) * 100;
  };
  const place = (percent: number) => {
    const el = ref.current!;
    el.parentElement!.style.setProperty('--split', `${percent}%`);
    const actual = current();
    el.setAttribute('aria-valuenow', String(Math.round(actual)));
    return actual;
  };
  const keep = (percent: number) => localStorage.setItem(kept, place(percent).toFixed(2));
  // A side that goes away or comes back goes with the strip moving there, instead of jumping: unless the strip is
  // following the pointer, which it has to do at once.
  const following = useRef(false);
  const sliding = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wasPushed = useRef(pushed);
  /** Moves the strip over a while, to wherever it is put next. */
  const slide = () => {
    if (following.current) return;
    const area = ref.current!.parentElement!;
    area.dataset.sliding = '';
    clearTimeout(sliding.current);
    sliding.current = setTimeout(() => {
      delete area.dataset.sliding;
      ref.current?.setAttribute('aria-valuenow', String(Math.round(current())));
    }, SLIDE_TIME);
  };
  useLayoutEffect(() => {
    if (wasPushed.current === pushed) return;
    wasPushed.current = pushed;
    slide();
  }, [pushed]);
  useEffect(() => () => clearTimeout(sliding.current), []);
  /** Puts the strip under the pointer. */
  const follow = (clientX: number) => {
    following.current = true;
    clearTimeout(sliding.current);
    delete ref.current!.parentElement!.dataset.sliding;
    place(toPercent(clientX));
  };
  const reset = () => {
    slide();
    onPush(null);
    place(home);
    localStorage.removeItem(kept);
  };

  useLayoutEffect(() => {
    place(Number(localStorage.getItem(kept)) || home);
  }, []);

  const toPercent = (clientX: number) => {
    const area = ref.current!.parentElement!.getBoundingClientRect();
    return ((clientX - grip.current - area.left) / area.width) * 100;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0;
    if (step && pushed) onPush(null);
    else if (step) keep(current() + step);
    else if (e.key === 'Enter') reset();
    else return;
    e.preventDefault();
  };

  const grab = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    following.current = false;
    const strip = ref.current!.getBoundingClientRect();
    grip.current = e.clientX - (strip.left + strip.width / 2);
    start.current = e.clientX;
    wasMoved.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const holds = (e: PointerEvent<HTMLElement>) => e.currentTarget.hasPointerCapture(e.pointerId);
  /** Let go: what moves the strip next, such as a page that wants room, slides it again. */
  const release = () => {
    following.current = false;
  };

  /** The line along one side. Moved the other way it takes the strip with it, like the middle. With the other side away it only brings that back. */
  const line = (side: 'left' | 'right') => {
    const outward = (e: PointerEvent) => (side === 'left' ? start.current - e.clientX : e.clientX - start.current);
    const name = pushed ? tr("{0} 다시 펴기", { 0: names[pushed] }) : tr("{0} 접기", { 0: names[side] });
    const isLeftward = pushed ? pushed === 'right' : side === 'left';
    return (
      <button
        key={side}
        className="split-line"
        data-side={side}
        data-back={!!pushed || undefined}
        data-way={isLeftward ? 'left' : 'right'}
        aria-label={name}
        title={tr("{0} · 누르거나 {1}으로 밀기", { 0: name, 1: isLeftward ? tr("왼쪽") : tr("오른쪽") })}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          grab(e);
          if (e.button === 0) e.currentTarget.dataset.held = ''; // shows at once, not after the pause of a pointer over it
        }}
        onPointerMove={(e) => {
          e.currentTarget.style.setProperty('--y', `${e.clientY - e.currentTarget.getBoundingClientRect().top}px`);
          if (!holds(e)) return;
          if (pushed) {
            if (Math.abs(outward(e)) < PUSH) return;
            wasMoved.current = true;
            following.current = true;
            return onPush(null); // the strip follows from here on
          }
          if (outward(e) < -2) wasMoved.current = true;
          if (wasMoved.current) follow(e.clientX);
          else if (outward(e) >= PUSH) onPush(side);
        }}
        onPointerUp={(e) => holds(e) && !pushed && wasMoved.current && keep(toPercent(e.clientX))}
        onLostPointerCapture={(e) => {
          delete e.currentTarget.dataset.held;
          release();
        }}
        onClick={(e) => (e.detail === 0 || !wasMoved.current) && onPush(pushed ? null : side)}
      >
        <span className="split-arrow" aria-hidden="true">
          {[0, 1, 2].map((i) => (isLeftward ? <ChevronLeft key={i} size={12} strokeWidth={2} /> : <ChevronRight key={i} size={12} strokeWidth={2} />))}
        </span>
      </button>
    );
  };

  return (
    <>
      <div
        ref={ref}
        className="splitter"
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("보드와 카드 너비 조절")}
        title={tr("끌어서 너비 조절 · 두 번 눌러 반반")}
        tabIndex={0}
        onMouseDown={(e) => e.preventDefault()} // the text being written keeps its focus
        onPointerDown={grab}
        onPointerMove={(e) => {
          if (!holds(e)) return;
          if (e.clientX !== start.current) e.currentTarget.dataset.held = ''; // moved, not just pressed: its lines show
          if (!pushed) follow(e.clientX);
          else if (Math.abs(e.clientX - start.current) >= PUSH) {
            following.current = true;
            onPush(null); // it follows from here on
          }
        }}
        onPointerUp={(e) => holds(e) && !pushed && e.clientX !== start.current && keep(toPercent(e.clientX))}
        onLostPointerCapture={(e) => {
          delete e.currentTarget.dataset.held;
          release();
        }}
        onDoubleClick={reset}
        onKeyDown={onKeyDown}
      />
      {pushed !== 'left' && line('left')}
      {pushed !== 'right' && line('right')}
    </>
  );
}
