import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Dragging something to the trash on the strip, for what is not dragged with dnd-kit: the steps of a flow chart or of a
 * schedule. The trash is any element of class 'trash' under the pointer, so that it needs no wiring to it.
 */

/** Whether the pointer is over a trash. */
export const isOverTrash = (x: number, y: number) => document.elementsFromPoint(x, y).some((el) => el.matches('.trash'));

/** What is told while one is dragged. `onOver`: whether it is over the trash, and null once it is let go. */
export interface TrashDrag {
  onLift: () => void;
  onMove: (at: { x: number; y: number }) => void;
  onOver: (isOver: boolean | null) => void;
  onEnd: () => void;
  onTrash: () => void;
}

/**
 * Lets what was pressed be dragged out to the trash. It starts once the pointer has gone a few pixels, so that a click
 * stays a click; Esc puts it back.
 */
export function dragToTrash(e: Pick<ReactPointerEvent, 'button' | 'pointerType' | 'clientX' | 'clientY'>, drag: TrashDrag) {
  if (e.button || e.pointerType === 'touch') return;
  const from = { x: e.clientX, y: e.clientY };
  let isLifted = false;
  let isOver = false;
  const stop = new AbortController();
  const end = (isDropped: boolean) => {
    stop.abort();
    if (!isLifted) return;
    drag.onOver(null);
    drag.onEnd();
    if (isDropped && isOver) drag.onTrash();
  };
  const on = { signal: stop.signal };
  window.addEventListener('pointermove', (m) => {
    if (!isLifted) {
      if (Math.hypot(m.clientX - from.x, m.clientY - from.y) < 6) return;
      isLifted = true;
      drag.onLift();
      drag.onOver(false);
    }
    drag.onMove({ x: m.clientX, y: m.clientY });
    const now = isOverTrash(m.clientX, m.clientY);
    if (now !== isOver) drag.onOver((isOver = now));
  }, on);
  window.addEventListener('pointerup', () => end(true), on);
  window.addEventListener('pointercancel', () => end(false), on);
  window.addEventListener('keydown', (k) => {
    if (k.key !== 'Escape' || !isLifted) return;
    k.preventDefault();
    k.stopPropagation();
    end(false);
  }, { ...on, capture: true });
}
