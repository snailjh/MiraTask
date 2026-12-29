import { t as tr } from './i18n.ts';
import { type CSSProperties, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MiraChat } from './lazyParts.tsx';
import { type Expression, miraFace, setMira } from './livenote/mira.ts';

/** The two sides of the strip: the board on its left, and the right side, a card or what else is open there. */
type Side = 'board' | 'right';

/**
 * Mira on the strip above the trash, half her face hidden behind its edge, as one who looks out from behind it. She
 * runs to the side last pressed or moved into, the board's or the right one, and hides there: where she is shows
 * where one is. Pressed, she comes out, offers the tutorial, and where the AI's chat is on asks what one wants to do in
 * Mira Task and answers from its manual, making the place on the screen to press blink.
 */
export function MiraPeek() {
  const [at, setAt] = useState<CSSProperties | null>(null);
  const isOpen = !!at;
  const button = useRef<HTMLButtonElement>(null);
  const [isNear, setNear] = useState(false);
  const [side, setSide] = useState<Side>('board');
  const [doing, setDoing] = useState<Expression>('idle');
  const holder = useRef<HTMLSpanElement>(null);
  const face = useRef<HTMLElement | null>(null);
  const expression: Expression = doing !== 'idle' ? doing : isNear || isOpen ? 'attentive' : 'idle';
  useEffect(() => {
    if (!holder.current) return;
    if (!face.current) holder.current.append((face.current = miraFace({ expression })));
    else setMira(face.current, { expression });
  });
  // Pleased while the place blinks, and then herself again.
  useEffect(() => {
    if (doing !== 'happy') return;
    const timer = setTimeout(() => setDoing('idle'), 2400);
    return () => clearTimeout(timer);
  }, [doing]);
  // Which side one is on: where one presses, or where the focus goes, in the board's screen and not on the strip.
  useEffect(() => {
    const sideAt = (target: EventTarget | null, x: number) => {
      const strip = button.current?.closest('.strip');
      const space = strip?.closest('.workspace');
      if (!strip || !space?.contains(target as Node) || strip.contains(target as Node)) return;
      const box = strip.getBoundingClientRect();
      if (x < box.left) setSide('board');
      else if (x > box.right) setSide('right');
    };
    const pressed = (e: PointerEvent) => sideAt(e.target, e.clientX);
    const focused = (e: FocusEvent) => {
      const box = (e.target as Element).getBoundingClientRect?.();
      if (box) sideAt(e.target, box.left + box.width / 2);
    };
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('focusin', focused);
    return () => {
      document.removeEventListener('pointerdown', pressed, true);
      document.removeEventListener('focusin', focused);
    };
  }, []);
  // The window opens beside her over the side she is on, or over the other where that one has no room for it.
  const open = () => {
    const box = button.current!.getBoundingClientRect();
    const bottom = innerHeight - box.bottom;
    const onRight = side === 'right' ? innerWidth - box.right >= 400 : box.left < 400;
    setAt(onRight ? { left: box.right + 10, bottom } : { right: innerWidth - box.left + 10, bottom });
  };
  return (
    <>
      {at && createPortal(
        <Suspense fallback={null}>
          <MiraChat at={at} onClose={() => setAt(null)} onBusy={(busy) => setDoing(busy ? 'thinking' : 'idle')} onPointed={() => setDoing('happy')} />
        </Suspense>,
        document.body,
      )}
      <button
        ref={button}
        type="button"
        className="mira-peek"
        data-open={isOpen || undefined}
        data-side={side}
        aria-label={tr("미라에게 묻기")}
        data-tip={isOpen ? undefined : tr("미라에게 묻기")}
        aria-expanded={isOpen}
        onClick={() => (isOpen ? setAt(null) : open())}
        onPointerEnter={() => setNear(true)}
        onPointerLeave={() => setNear(false)}
      >
        <span ref={holder} className="mira-peek-face" />
      </button>
    </>
  );
}
