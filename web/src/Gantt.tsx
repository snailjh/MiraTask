import { t as tr, getLanguage } from './i18n.ts';
import { Check, Flag } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { utcDay } from '../../shared/dates.ts';
import { holidayOn, isFreeDay } from '../../shared/holidays.ts';
import { shiftDate, workday, workdays } from '../../shared/process.ts';
import type { Card, Column, User } from '../../shared/types.ts';
import { useHolidays } from './api.ts';
import { criticalLinks } from './FlowChart.tsx';
import { formatDay, stageOf, today } from './format.ts';
import { later, outlook, span, toRow, type Row } from './timeline.ts';
import { dragToTrash } from './trash.ts';
import { AssigneeMark } from './ui.tsx';

const NAMES = 168; // px for the names on the left
const ROW = 36;
const BAR = 18;
const DAY = 86_400_000;
const SPACE = 21; // days on both sides while a bar is being dragged
const EDGE = 48; // px from the side, where dragging scrolls
const AIM = 290; // px for the dates of the bar that is dragged, at most

const toDay = (date: string) => Date.parse(date) / DAY;
const toDate = (day: number) => new Date(day * DAY);
const dateOf = utcDay;

/** Between which days a step can begin: after those it waits for, or, once it has begun, not later than today. */
export function startLimits(card: Card, { cards, columns }: { cards: Card[]; columns: Column[] }): { min?: string; max?: string } {
  const from = card.dueFrom?.slice(0, 10);
  if (stageOf(columns, card.columnId) !== 'todo') return { max: later(today(), card.startDate) };
  const before = later(...cards.filter((c) => card.after.includes(c.id)).map((c) => (stageOf(columns, c.columnId) === 'done' && c.doneDate) || c.dueDate));
  const min = before && shiftDate(before, 1);
  return { min: min && from && from < min ? from : min };
}

type Part = 'both' | 'from' | 'to';

/** A bar that is being dragged. */
interface Drag {
  id: number;
  part: Part;
  /** Where it was taken hold of, in days. */
  at: number;
  /** By how many days it has been moved. */
  days: number;
  /** As it was. */
  from: string;
  to: string;
  min?: string;
  max?: string;
}

/** The dates that a bar is dragged to. They are never on a weekend, unless they were before. */
function dragged({ part, days, from, to, min, max }: Drag): { from: string; to: string } {
  const move = (date: string) => {
    const next = utcDay(toDate(toDay(date) + days));
    return days > 0 ? workday(next, 0) : shiftDate(shiftDate(next, 1), -1);
  };
  if (!days) return { from, to };
  if (part === 'to') return { from, to: later(from, move(to)) };
  let start = move(from);
  if (min && start < min) start = min;
  if (max && start > max) start = max;
  if (part === 'from') return { from: start < to ? start : to, to };
  return { from: start, to: start === from ? to : workday(start, workdays(from, to) - 1) };
}

/** About how wide a few short words are at the size on the bars, in px. */
const textWidth = (text: string) => text.length * 7 + 2;

const lateText = (days: number) => (days > 0 ? tr("{0}일 늦음", { 0: days }) : tr("{0}일 빠름", { 0: -days }));

function tell({ card, state, from, to, overdue, late }: Row): string {
  const { planned, slack } = card.process!;
  return [
    card.title,
    !from || !to ? tr("종료일이 없습니다") : tr("{0}: {1} · 근무일 {2}일", { 0: state === 'done' ? tr("한 날") : state === 'doing' ? tr("진행 중") : tr("예정"), 1: span(from, to), 2: workdays(from, to) }),
    planned.from && planned.to && tr("처음 계획: {0}", { 0: span(planned.from, planned.to) }),
    late !== 0 && tr("계획보다 근무일 {0}", { 0: lateText(late) }),
    overdue && tr("종료일이 지났습니다"),
    state !== 'done' && (slack ? tr("여유 {0}일", { 0: slack }) : card.process!.isCritical && tr("크리티컬 패스")),
  ].filter(Boolean).join('\n');
}

function Outlook({ cards, columns, now }: { cards: Card[]; columns: Column[]; now: string }) {
  const { end, planned, late, isDone } = outlook(cards, columns, now);
  if (!end) return null;
  return (
    <p className="gantt-outlook">
      {isDone ? <><b>{formatDay(end)}</b>{tr("에 끝났습니다.")}</> : <>{tr("이대로면 ")}<b>{formatDay(end)}</b>{tr("에 끝납니다.")}</>}{' '}
      {planned && <span data-late={late > 0 || undefined}>{late ? tr("처음 계획보다 근무일 {0}", { 0: lateText(late) }) : tr("처음 계획과 같음")}</span>}
    </p>
  );
}

/** The steps of a process on a time line. `cards` are in the order of the steps. */
export function Gantt(props: {
  cards: Card[];
  columns: Column[];
  users: User[];
  selected?: number;
  onPick: (id: number) => void;
  /** A step pressed twice: a look at its card. */
  onOpen?: (id: number) => void;
  /** All cards as they would be if a step had these dates. */
  tryDates: (id: number, from: string, to: string) => Card[];
  onDates?: (id: number, from: string, to: string) => void;
  /** Lets a step be dragged out to the trash, to delete it: by its row, or up or down off its bar. */
  onTrash?: (id: number) => void;
  onOverTrash?: (isOver: boolean | null) => void;
}) {
  useHolidays(); // drawn again when the days off change
  const { columns, users, selected, onDates } = props;
  const now = today();
  const [drag, setDrag] = useState<Drag | null>(null);
  const aim = drag && dragged(drag);
  const isMoved = !!aim && (aim.from !== drag.from || aim.to !== drag.to);
  const tried = isMoved && props.tryDates(drag.id, aim.from, aim.to);
  const cards = tried ? props.cards.map((c) => tried.find((t) => t.id === c.id)!) : props.cards;
  const rows = cards.map((c) => toRow(c, columns, now));
  const critical = useMemo(() => criticalLinks(cards.map((c) => ({ id: c.id, after: c.after, together: c.together, isCritical: c.process!.isCritical }))), [cards]);

  const area = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    watch.observe(area.current!);
    setRoom(area.current!.clientWidth);
    return () => watch.disconnect();
  }, []);

  const scale = (rows: Row[]) => {
    const dates = rows.flatMap((r) => [r.from, r.to, r.free, r.card.process!.planned.from, r.card.process!.planned.to].filter((d) => d !== null));
    // Today only counts as long as there is something to do.
    if (rows.some((r) => r.state !== 'done')) dates.push(now);
    const all = dates.map(toDay);
    const first = Math.min(...all) - 1;
    const count = Math.max(...all) - first + 5; // with room for a few words after the last bar
    return { first, count, width: Math.max(9, Math.min(34, Math.floor((room - NAMES) / count))) };
  };
  let { first, count, width } = scale(rows);
  if (drag) {
    // The days stay as wide as they were, with room to drag into.
    const old = scale(props.cards.map((c) => toRow(c, columns, now)));
    const end = Math.max(first + count, old.first + old.count) + SPACE;
    first = Math.min(first, old.first) - SPACE;
    count = end - first;
    width = old.width;
  }
  const x = (date: string) => (toDay(date) - first) * width;
  /** To the end of a day. */
  const xAfter = (date: string) => x(date) + width;

  // What is seen stays in its place when days are added before it. `left` is how far it was scrolled before there were fewer.
  const seen = useRef({ first, width, left: 0 });
  useLayoutEffect(() => {
    const { left } = seen.current;
    if (seen.current.width === width) area.current!.scrollLeft = left + (seen.current.first - first) * width;
    seen.current = { first, width, left: area.current!.scrollLeft };
  }, [first, width]);

  /** The day under the pointer, as a number with a fraction. */
  const dayAt = (x: number) => seen.current.first + (x + area.current!.scrollLeft) / seen.current.width;
  /** Set until the click that ends a drag, which is not meant for the step. */
  const hasDragged = useRef(false);
  /** A step dragged out to the trash, and where the pointer is. */
  const [lifted, setLifted] = useState<{ id: number; x: number; y: number } | null>(null);
  /** Where dates are changed here too, only from outside the bar, which is dragged for its dates, or up or down off it. */
  const lift = (e: Pick<PointerEvent, 'button' | 'pointerType' | 'clientX' | 'clientY' | 'target'>, id: number) => {
    hasDragged.current = false;
    const { onTrash } = props;
    if (!onTrash || (onDates && (e.target as Element).closest('.gantt-bar'))) return;
    dragToTrash(e, {
      onLift: () => (hasDragged.current = true),
      onMove: (at) => setLifted({ id, ...at }),
      onOver: (isOver) => props.onOverTrash?.(isOver),
      onEnd: () => setLifted(null),
      onTrash: () => onTrash(id),
    });
  };
  const onGrab = (e: PointerEvent, row: Row, part: Part) => {
    hasDragged.current = false;
    if (!onDates || e.button || row.state === 'done') return;
    const { from, to } = row;
    const grabbed: Drag = { id: row.card.id, part, at: dayAt(e.clientX), days: 0, from: from!, to: to!, ...startLimits(row.card, { cards: props.cards, columns }) };
    const left = e.clientX;
    const top = e.clientY;
    let x = left;
    let now: Drag | null = null;
    let frame = 0;
    const stop = new AbortController();
    const follow = () => {
      const days = Math.round(dayAt(x) - grabbed.at);
      if (now && days === now.days) return;
      now = { ...grabbed, days };
      setDrag(now);
    };
    const scroll = () => {
      const { left, right } = area.current!.getBoundingClientRect();
      const by = x > right - EDGE ? x - right + EDGE : x < left + NAMES + EDGE ? x - left - NAMES - EDGE : 0;
      if (by) {
        area.current!.scrollLeft += Math.sign(by) * Math.min(12, Math.abs(by) / 4);
        follow();
      }
      frame = requestAnimationFrame(scroll);
    };
    const end = (isDropped: boolean) => {
      stop.abort();
      cancelAnimationFrame(frame);
      setDrag(null);
      if (!now || !isDropped) return;
      const next = dragged(now);
      if (next.from !== from || next.to !== to) onDates(now.id, next.from, next.to);
    };
    const on = { signal: stop.signal };
    window.addEventListener('pointermove', (e) => {
      x = e.clientX;
      if (!now) {
        // Off the bar up or down, to the trash.
        if (props.onTrash && Math.abs(e.clientY - top) > 12 && Math.abs(e.clientY - top) > 1.5 * Math.abs(x - left)) {
          stop.abort();
          lift({ button: 0, pointerType: 'mouse', clientX: left, clientY: top, target: area.current! }, row.card.id);
          return;
        }
        if (Math.abs(x - left) < 4) return;
        hasDragged.current = true;
        area.current!.blur(); // pressing it gave it the focus, which Esc would show
        area.current!.toggleAttribute('data-quiet', area.current!.scrollWidth <= area.current!.clientWidth);
        frame = requestAnimationFrame(scroll);
      }
      follow();
    }, on);
    window.addEventListener('pointerup', () => end(true), on);
    window.addEventListener('pointercancel', () => end(false), on);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !now) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      end(false);
    }, { ...on, capture: true });
  };

  // The present is what matters, in a process that takes longer than fits.
  const todayAt = x(now);
  useEffect(() => {
    if (room) area.current!.scrollLeft = todayAt - (room - NAMES) / 3;
  }, [!room]);
  useEffect(() => {
    area.current!.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  const days = Array.from({ length: count }, (_, i) => toDate(first + i));
  const months = days.flatMap((d, i) => (i === 0 || d.getUTCDate() === 1 ? [{ at: i, text: getLanguage() !== 'ko' ? new Intl.DateTimeFormat(getLanguage(), { month: 'short', year: d.getUTCFullYear() === new Date().getFullYear() ? undefined : 'numeric', timeZone: 'UTC' }).format(d) : tr("{0}{1}월", { 0: d.getUTCFullYear() === new Date().getFullYear() ? '' : tr("{0}년 ", { 0: d.getUTCFullYear() }), 1: d.getUTCMonth() + 1 }) }] : []));
  // The flag on the last day is in the row of the months, whose names give way to it.
  const end = later(...rows.map((r) => r.to)) as string | undefined;
  const endAt = end ? toDay(end) - first : -1;
  const endX = (endAt + 0.5) * width;
  const flag = end ? formatDay(end).length * 8 + 20 : 0; // px
  const isFlipped = endX + flag > Math.max(count * width, room - NAMES);
  const isFree = (from: number, to: number) => !end || to < endX - (isFlipped ? flag : 8) || from > endX + (isFlipped ? 8 : flag);
  const indexOf = new Map(rows.map((r, i) => [r.card.id, i]));
  const lines = rows.flatMap((r, i) =>
    r.card.after.flatMap((id) => {
      const before = rows[indexOf.get(id) ?? -1];
      if (!before?.to || !r.from) return [];
      // What begins together with it is drawn from its front.
      const together = !!r.card.together?.includes(id) && !!before.from;
      const start = together ? x(before.from!) + Math.min(7, width / 2) : xAfter(before.to) - Math.min(7, width / 2);
      const top = indexOf.get(id)! * ROW + (ROW + BAR) / 2;
      const middle = i * ROW + ROW / 2;
      const front = x(r.from);
      const isCritical = critical.has(`${id}-${r.card.id}`);
      // From below the end of the one before to the front of the next one, or onto its top when that began earlier.
      return [{ key: `${id}-${r.card.id}`, isCritical, together, path: front > start ? `M${start} ${top}V${middle}H${front}` : `M${start} ${top}V${middle - BAR / 2}` }];
    }),
  );

  return (
    <>
      <Outlook cards={cards} columns={columns} now={now} />
      <div className="gantt" ref={area} data-dragging={drag?.part} onScroll={(e) => { seen.current.left = e.currentTarget.scrollLeft; }} tabIndex={0} role="group" aria-label={tr("일정")}>
        {room > 0 && (
          <div className="gantt-sheet" style={{ width: NAMES + count * width, '--names': `${NAMES}px`, '--row': `${ROW}px`, '--bar': `${BAR}px` } as React.CSSProperties}>
            <header>
              <div className="gantt-dates" aria-hidden="true">
                {months.map(({ at, text }, i) => ((months[i + 1]?.at ?? count) - at) * width > text.length * 8 + 8 && isFree(at * width, at * width + text.length * 8 + 8) && <b key={at} style={{ left: at * width }}>{text}</b>)}
                {days.map((d, i) => (width >= 20 || i === endAt || (d.getUTCDay() === 1 && Math.abs(i - endAt) * width > 20)) && (
                  <span key={i} style={width >= 20 ? { left: i * width, width } : i === endAt ? { left: endX - 10, width: 20 } : { left: i * width }} data-free={isFreeDay(dateOf(d)) || undefined} title={holidayOn(dateOf(d))} data-today={first + i === toDay(now) || undefined} data-end={i === endAt || undefined}>{d.getUTCDate()}</span>
                ))}
              </div>
              {end && (
                <p className="gantt-end" role="img" aria-label={tr("최종 종료일 {0}", { 0: formatDay(end) })} title={tr("최종 종료일: {0}", { 0: formatDay(end) })} data-flipped={isFlipped || undefined} style={{ left: NAMES + endX }}>
                  <Flag size={14} fill="currentColor" />
                  {formatDay(end)}
                </p>
              )}
            </header>
            <div className="gantt-back" aria-hidden="true">
              {days.map((d, i) => isFreeDay(dateOf(d)) && <i key={i} style={{ left: i * width, width }} title={holidayOn(dateOf(d))} />)}
              <svg width={count * width} height={rows.length * ROW}>
                {lines.toSorted((a, b) => Number(a.isCritical) - Number(b.isCritical)).map((l) => <path key={l.key} d={l.path} data-critical={l.isCritical || undefined} data-together={l.together || undefined} />)}
              </svg>
              {todayAt >= 0 && todayAt < count * width && <i className="gantt-today" style={{ left: todayAt + width / 2 }} />}
            </div>
            <ol>
              {rows.map((row, i) => {
                const { card, state, from, to, overdue, free, late } = row;
                const { planned, isCritical } = card.process!;
                const tail = later(to, overdue, free);
                // How many working days it takes: in the bar, or after it when that is too short.
                const length = from && to ? tr("{0}일", { 0: workdays(from, to) }) : '';
                const barWidth = from && to ? xAfter(to) - x(from) : 0;
                const isInside = barWidth >= textWidth(length) + (state === 'done' ? 14 : 0) + 8;
                // On the filled part of a bar, which is dark: all of it when done, up to today while doing.
                const isOnFill = state === 'done' || (state === 'doing' && !!from && xAfter(now) - x(from) >= (barWidth + textWidth(length)) / 2);
                // Right after the bar, over what follows it; the difference to the plan goes after all of it.
                const outside = to ? xAfter(to) + 4 : 0;
                const lateAt = Math.max(tail ? xAfter(tail) + 5 : 0, isInside ? 0 : outside + textWidth(length) + 4);
                return (
                  <li key={card.id} title={props.onOpen ? tr("{0} · 두 번 눌러 카드 보기", { 0: tell(row) }) : tell(row)} data-selected={card.id === selected || undefined} data-dragged={card.id === drag?.id || card.id === lifted?.id || undefined} onPointerDown={(e) => lift(e, card.id)} onClick={(e) => !hasDragged.current && !(props.onOpen && e.detail > 1) && props.onPick(card.id)} onDoubleClick={() => !hasDragged.current && props.onOpen?.(card.id)}>
                    <button className="gantt-name" aria-pressed={card.id === selected}>
                      <AssigneeMark user={users.find((u) => u.id === card.assigneeId)} size={20} isDone={state === 'done'} />
                      <span><small>{i + 1}</small> {card.title}</span>
                    </button>
                    {from && to ? (
                      <div className="gantt-track" data-critical={isCritical || undefined}>
                        {free && <i className="gantt-free" style={{ left: xAfter(to), width: xAfter(free) - xAfter(to) }} />}
                        {overdue && <i className="gantt-over" style={{ left: xAfter(to), width: xAfter(overdue) - xAfter(to) }} />}
                        <i className="gantt-bar" data-stage={state} data-fixed={state === 'done' || !onDates || undefined} onPointerDown={(e) => onGrab(e, row, 'both')} style={{ left: x(from), width: xAfter(to) - x(from), '--gone': `${Math.max(0, xAfter(now) - x(from))}px` } as React.CSSProperties}>
                          {state === 'done' && <Check size={12} strokeWidth={2} />}
                          {isInside && <span className="gantt-days" data-on-fill={isOnFill || undefined}>{length}</span>}
                        </i>
                        {!isInside && <span className="gantt-days" data-outside style={{ left: outside }}>{length}</span>}
                        {state !== 'done' && onDates && (['from', 'to'] as const).map((part) => (
                          <i key={part} className="gantt-grip" data-part={part} title={part === 'from' ? tr("끌어서 시작일 바꾸기") : tr("끌어서 종료일 바꾸기")} style={{ left: part === 'from' ? x(from) : xAfter(to) }} onPointerDown={(e) => onGrab(e, row, part)} />
                        ))}
                        {card.id === drag?.id && (
                          <output className="gantt-aim" data-below={!i || undefined} style={{ left: Math.max(area.current!.scrollLeft + 6, Math.min(x(from), area.current!.scrollLeft + room - NAMES - AIM)) }}>
                            {drag.part !== 'to' && <b>{formatDay(from)}</b>}{drag.part === 'both' && from !== to && ' ~ '}{(drag.part === 'to' || (drag.part === 'both' && from !== to)) && <b>{formatDay(to)}</b>}{tr(" · 근무일 ")}{workdays(from, to)}{tr("일 ")}</output>
                        )}
                        {planned.from && planned.to && (planned.from !== from || planned.to !== to) && (
                          <i className="gantt-planned" style={{ left: x(planned.from), width: xAfter(planned.to) - x(planned.from) }} />
                        )}
                        {late !== 0 && <em data-late={late > 0 || undefined} style={{ left: lateAt }}>{late > 0 ? tr("+{0}일", { 0: late }) : tr("−{0}일", { 0: -late })}</em>}
                      </div>
                    ) : (
                      <div className="gantt-track"><small style={{ left: Math.max(0, todayAt) }}>{tr("종료일 없음")}</small></div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
      {lifted && <p className="drag-chip" style={{ left: lifted.x + 12, top: lifted.y - 40 }}>{cards.find((c) => c.id === lifted.id)?.title}</p>}
    </>
  );
}
