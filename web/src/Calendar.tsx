import { formatMonth, weekdays } from './format.ts';
import { t as tr } from './i18n.ts';
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { utcDay } from '../../shared/dates.ts';
import { holidayOn } from '../../shared/holidays.ts';
import { useHolidays } from './api.ts';
import { formatDay, today } from './format.ts';
import { Menu } from './ui.tsx';

const DAY = 86_400_000;

// Dates are YYYY-MM-DD, and counted in UTC, where every day has 24 hours.
const iso = utcDay;
const addDays = (date: string, n: number) => iso(Date.parse(date) + n * DAY);
/** The same day in another month, or the last one of a month that is shorter. */
function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

interface Props {
  name?: string;
  value: string | null;
  onPick: (date: string | null) => void;
  isInline?: boolean;
  /** The first and the last day that can be picked. */
  min?: string;
  max?: string;
  /** Whether there always has to be a date. */
  isRequired?: boolean;
  /** A stretch of days to color. `picks` is the end of it that is being picked, which follows the pointer. */
  period?: { from: string | null; to: string | null; picks?: 'from' | 'to' };
}

/** A month to pick a day from, for inside a menu, or else in line with the text around it. */
export function Calendar({ name, value, onPick, isInline, min, max, isRequired, period }: Props) {
  useHolidays(); // drawn again when the days off change
  const now = today();
  const isOut = (date: string) => (!!min && date < min) || (!!max && date > max);
  /** The day that is about to be picked. */
  const [aim, setAim] = useState<string | null>(null);
  const from = (period?.picks === 'from' && aim) || period?.from;
  const to = (period?.picks === 'to' && aim) || period?.to;
  const inPeriod = (date: string) =>
    !from || !to || from > to || date < from || date > to ? undefined : from === to ? 'only' : date === from ? 'from' : date === to ? 'to' : 'within';
  /** The day the arrow keys are on. Its month is the one shown. */
  const [day, setDay] = useState(value ?? now);
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(!isInline); // whether the keyboard moved, and focus has to go along

  const first = `${day.slice(0, 8)}01`;
  const start = addDays(first, -new Date(first).getUTCDay());

  // Below the button that opened it, as far as there is room to the right.
  useLayoutEffect(() => {
    if (isInline) return;
    const panel = ref.current!.parentElement!;
    const x = (panel.previousElementSibling as HTMLElement).offsetLeft;
    const room = (panel.offsetParent as HTMLElement).clientWidth - panel.offsetWidth;
    panel.style.right = 'auto';
    panel.style.left = `${Math.max(0, Math.min(x, room))}px`;
  }, []);

  useEffect(() => {
    if (follow.current) ref.current!.querySelector<HTMLElement>('[tabindex="0"]')!.focus({ preventScroll: true });
    follow.current = false;
  }, [day]);

  const pick = (date: string) => {
    if (isOut(date)) return;
    setDay(date);
    onPick(date);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const next = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      PageUp: () => addMonths(day, -1),
      PageDown: () => addMonths(day, 1),
    }[e.key];
    if (!next) return;
    e.preventDefault();
    follow.current = true;
    setDay(next());
    setAim(next());
  };

  return (
    <div className="calendar" ref={ref}>
      <header>
        <button type="button" className="icon-button" aria-label={tr("이전 달")} title={tr("이전 달")} onClick={() => setDay(addMonths(day, -1))}><ChevronLeft size={18} /></button>
        <strong aria-live="polite">{formatMonth(day)}</strong>
        <button type="button" className="icon-button" aria-label={tr("다음 달")} title={tr("다음 달")} onClick={() => setDay(addMonths(day, 1))}><ChevronRight size={18} /></button>
      </header>
      <div className="days" onKeyDown={onKeyDown} onMouseLeave={() => setAim(null)}>
        {weekdays().map((w) => <span key={w}>{w}</span>)}
        {Array.from({ length: 42 }, (_, i) => addDays(start, i)).map((date) => (
          <button
            key={date}
            tabIndex={date === day ? 0 : -1}
            aria-label={[formatDay(date), holidayOn(date)].filter(Boolean).join(' ')}
            title={holidayOn(date)}
            data-holiday={!!holidayOn(date) || undefined}
            aria-pressed={date === value}
            aria-current={date === now ? 'date' : undefined}
            data-period={inPeriod(date)}
            data-other={date.slice(0, 7) !== day.slice(0, 7) || undefined}
            aria-disabled={isOut(date) || undefined}
            type="button"
            onMouseEnter={() => setAim(isOut(date) ? null : date)}
            onClick={() => pick(date)}
          >
            {Number(date.slice(8))}
          </button>
        ))}
      </div>
      <footer>
        {([[tr("오늘"), 0], [tr("내일"), 1], [tr("일주일 뒤"), 7]] as const).map(([name, n]) => (
          <button key={n} type="button" className="button small" disabled={isOut(addDays(now, n))} onClick={() => pick(addDays(now, n))}>{name}</button>
        ))}
        {value && !isInline && !isRequired && <button type="button" className="link" onClick={() => onPick(null)}>{name}{tr(" 지우기")}</button>}
      </footer>
    </div>
  );
}

/** A date that shows a calendar when it is pressed. */
export function DateField({ name, Icon, value, title, onSave, isReadOnly, ...rest }: Pick<Props, 'period' | 'min' | 'max' | 'isRequired'> & { name: string; Icon: LucideIcon; value: string | null; title?: string; onSave: (v: string | null) => void; isReadOnly?: boolean }) {
  const label = value ? `${name} ${formatDay(value)}` : tr("{0} 없음", { 0: name });
  if (isReadOnly) {
    return (
      <span className={value ? 'prop fixed is-set' : 'prop fixed'} title={title ?? label}>
        <Icon size={16} /> {value ? <><span className="prop-name">{name}</span> {formatDay(value)}</> : label}
      </span>
    );
  }
  return (
    <Menu
      label={label}
      title={title}
      className={value ? 'prop is-set' : 'prop'}
      trigger={<><Icon size={16} /> {value ? <><span className="prop-name">{name}</span> {formatDay(value)}</> : label}</>}
    >
      {(close) => (
        <Calendar
          {...rest}
          name={name}
          value={value}
          onPick={(date) => {
            if (date !== value) onSave(date);
            close();
          }}
        />
      )}
    </Menu>
  );
}
