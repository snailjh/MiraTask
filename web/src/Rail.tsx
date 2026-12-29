import { t as tr } from './i18n.ts';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';

export interface RailItem {
  /** The `data-section` of the part it leads to. */
  id: string;
  name: string;
  Icon: LucideIcon;
  count?: number;
}

const still = matchMedia('(prefers-reduced-motion: reduce)');

/** One bookmark on the strip between the board and the right side, with an icon for each part of the right side that scrolls to it. */
export function Rail({ items, area }: { items: RailItem[]; area: RefObject<HTMLElement | null> }) {
  /** The part being read. Null while everything fits on the screen. */
  const [current, setCurrent] = useState<string | null>(null);
  /** Until then, scrolling is our own and does not change `current`. */
  const ownScroll = useRef(0);
  const find = (id: string) => area.current?.querySelector<HTMLElement>(`[data-section="${id}"]`);

  /** How far down a part is. What stands above the first one belongs to it, such as the title, unless it is something longer. */
  const topOf = (id: string) => {
    const el = area.current!;
    const top = el.scrollTop + (find(id)?.getBoundingClientRect().top ?? Infinity) - el.getBoundingClientRect().top - 12;
    return id === items[0].id && top < 100 ? 0 : top;
  };

  const measure = () => {
    const el = area.current!;
    if (el.scrollHeight <= el.clientHeight + 1) return setCurrent(null);
    if (Date.now() < ownScroll.current) {
      ownScroll.current = Date.now() + 150;
      return;
    }
    const isAtEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    const line = isAtEnd ? Infinity : el.scrollTop < 2 ? 0 : el.getBoundingClientRect().top + el.clientHeight / 3;
    const passed = items.filter((i) => (find(i.id)?.getBoundingClientRect().top ?? Infinity) <= line);
    setCurrent(passed.at(-1)?.id ?? (items.length && topOf(items[0].id) <= el.scrollTop ? items[0].id : null));
  };

  useEffect(() => {
    const el = area.current!;
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    return () => el.removeEventListener('scroll', measure);
  });

  const go = (id: string) => {
    const el = area.current!;
    const part = find(id);
    if (!part) return;
    const top = topOf(id);
    ownScroll.current = Date.now() + 300;
    el.scrollTo({ top, behavior: still.matches ? 'auto' : 'smooth' });
    if (el.scrollHeight > el.clientHeight + 1) setCurrent(id);
    // Shows the place also when there was nothing to scroll.
    const glow = { background: 'var(--accent-soft)', boxShadow: '0 0 0 8px var(--accent-soft)', borderRadius: '2px' };
    part.animate([glow, { ...glow, offset: 0.5 }, { ...glow, background: 'transparent', boxShadow: '0 0 0 8px transparent' }], 1100);
  };

  return (
    <nav className="rail" aria-label={tr("오른쪽 화면에서 이동")}>
      {items.length > 0 && (
        <div>
          {items.map(({ id, name, Icon, count }) => (
            <button
              key={id}
              data-part={id}
              aria-label={count ? tr("{0} {1}개", { 0: name, 1: count }) : name}
              data-tip={name}
              aria-current={current === id ? 'true' : undefined}
              onMouseDown={(e) => e.preventDefault()} // the text being written keeps its focus
              onClick={() => go(id)}
            >
              <Icon size={18} />
              {!!count && <span>{count}</span>}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
}
