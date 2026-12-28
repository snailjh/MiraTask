import { stageOf, today } from './format.ts';
import { plainText, type RichNode } from './richText.ts';
import type { Card, Column, WorkReportSettings } from './types.ts';
import { addDays, columnsOf } from './weekly.ts';

/**
 * The 주간업무 of a team, as its office keeps it: for each 과제 (◇) the 작업 (-) under it and what is said of them (ㆍ), in
 * two periods side by side, with when each is finished and who does it. Made of the cards of the board and of the boards
 * it takes in, to be pasted into a 한글 document.
 */

/** What 완료일정 says of work that goes on past the period. */
export const GOES_ON = '계속';
/** The heading in a body whose list is told under the card, as ㆍ. */
export const REPORT_HEADING = '보고';
/** The most weeks a period spans. */
export const MOST_WEEKS = 4;
/** The most boards taken in. */
export const MOST_SOURCES = 20;

export const NO_SETTINGS: WorkReportSettings = { sources: [], weeks: [1, 1], order: [], dates: {} };

export interface Period {
  /** Monday of the first week, and Sunday of the last: what was done on a weekend counts. */
  from: string;
  to: string;
}

/** A period of whole weeks from a Monday. */
export const periodOf = (monday: string, weeks: number): Period => ({ from: monday, to: addDays(monday, weeks * 7 - 1) });

/** Like 12/19, as 완료일정 says it. */
export const slashed = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
/** Like 12. 19. */
export const dotted = (day: string) => `${Number(day.slice(5, 7))}. ${Number(day.slice(8))}.`;
/** The working days of a period, as its head says: (12. 15. ~ 12. 19.) */
export const periodHead = (p: Period) => `(${dotted(p.from)} ~ ${dotted(addDays(p.to, -2))})`;

/** A line of the list under 보고 in a body. */
export interface ReportItem {
  text: string;
  /** 0 for the list itself, a 작업 (-); 1 for what is listed under an item, and deeper (ㆍ). */
  depth: 0 | 1;
  /** Ticked: done, so 실적 only; not ticked: still to do, so 계획 only; null, not a checklist item: both. */
  done: boolean | null;
  /** 완료일정 written at its end in brackets, like (12/23), as M/D. */
  date: string | null;
  /** Written by the AI and not yet by anyone, so not in the body. */
  isDraft?: boolean;
}

const DATE_PART = /^~?\s*(\d{1,2})\s*[/.]\s*(\d{1,2})\s*\.?\s*(?:\(.\))?\s*(?:까지)?$/;

/**
 * The 완료일정 written at the end of a line in brackets, like (12/23), (12. 23.) or (지원팀, 12/22까지), and the line
 * without it. What else is in the brackets stays.
 */
export function dateAtEnd(words: string): { text: string; date: string | null } {
  const end = /\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/.exec(words);
  if (!end) return { text: words, date: null };
  const parts = end[1].split(/\s*[,·]\s*/);
  const at = parts.findIndex((p) => DATE_PART.test(p.trim()));
  if (at < 0) return { text: words, date: null };
  const [, m, d] = DATE_PART.exec(parts[at].trim())!;
  const rest = parts.filter((_, i) => i !== at).join(', ');
  return { text: `${words.slice(0, end.index).trim()}${rest ? ` (${rest})` : ''}`, date: `${Number(m)}/${Number(d)}` };
}

/** The list under the heading 보고 in a body, item by item, as deep as it is. */
export function reportItems(doc: RichNode | null): ReportItem[] {
  const blocks = doc?.content ?? [];
  const at = blocks.findIndex((b) => b.type === 'heading' && plainText(b).trim() === REPORT_HEADING);
  if (at < 0) return [];
  const level = Number(blocks[at].attrs?.level ?? 1);
  const items: ReportItem[] = [];
  const isList = (n: RichNode) => ['bulletList', 'orderedList', 'taskList'].includes(n.type);
  const visit = (list: RichNode, depth: number, done: boolean | null) => {
    for (const item of list.content ?? []) {
      const own = (item.content ?? []).filter((n) => !isList(n));
      const words = own.map((n) => plainText({ type: 'doc', content: [n] })).join(' ').replace(/\s+/g, ' ').trim();
      const isDone = item.type === 'taskItem' ? item.attrs?.checked === true : done;
      const { text, date } = dateAtEnd(words);
      if (text) items.push({ text, depth: depth ? 1 : 0, done: isDone, date });
      for (const sub of (item.content ?? []).filter(isList)) visit(sub, depth + 1, isDone);
    }
  };
  for (const block of blocks.slice(at + 1)) {
    if (block.type === 'heading' && Number(block.attrs?.level ?? 1) <= level) break;
    if (isList(block)) visit(block, 0, null);
  }
  return items;
}

/** A board whose cards go into the report. */
export interface Source {
  board: { id: number; name: string };
  /** A process carried out on a board of its own: it is one 과제, and its cards are the 작업. */
  isRun: boolean;
  cards: Card[];
  columns: Column[];
  /** Only what these people do, when the board is not the team's own. */
  onlyOf: number[] | null;
}

export interface Line {
  /** What its 완료일정 written by hand is kept under: the card (and the item of its body) and the period. */
  key: string | null;
  mark: '◇' | '-' | 'ㆍ';
  text: string;
  /** 완료일정 as the cards say it, and as it is shown, written by hand or not. */
  auto: string;
  date: string;
  /** Of a draft the AI wrote, not yet in the body. */
  isDraft?: boolean;
  /** A 작업 that is a card of its own, a subtask or a step: where it is, to open it. */
  card?: { boardId: number; number: number; fromBoardId?: number };
  /** A line of the list in a body: ticked, not ticked, or not a checklist item (null). */
  done?: boolean | null;
}

export interface Task {
  /** c and the card's id, or b and the board's id for a process of its own. */
  key: string;
  boardId: number;
  /** For each period. */
  sides: [Line[], Line[]];
  /** Who does it, and then who else does any of its 작업. */
  who: number[];
}

/** A card, or a whole process as if it were one. */
interface Work {
  isDone: boolean;
  isDoing: boolean;
  startDate: string | null;
  dueDate: string | null;
  doneDate: string | null;
}

/** Whether work belongs in a period: done in it, or planned to go on in it. Late work goes on until it is done. */
function isIn(w: Work, p: Period): boolean {
  if (w.isDone) return !!w.doneDate && w.doneDate >= p.from && w.doneDate <= p.to;
  const begin = w.startDate && (!w.dueDate || w.startDate < w.dueDate) ? w.startDate : w.dueDate;
  if (!w.dueDate) return w.isDoing || (!!begin && begin <= p.to);
  if (w.dueDate < today()) return begin! <= p.to;
  return begin! <= p.to && w.dueDate >= p.from;
}

/** When it was finished; else its end if that is in the period; else it goes on. */
function dateIn(w: Work, p: Period): string {
  if (w.isDone) return w.doneDate ? slashed(w.doneDate) : GOES_ON;
  return w.dueDate && w.dueDate >= p.from && w.dueDate <= p.to ? slashed(w.dueDate) : GOES_ON;
}

/**
 * The 과제 of the report, in the order that was chosen and then as the boards have them. `items`: the list under 보고 in
 * the body of a card. Under a card it gives the 작업 (-) and what is said of them (ㆍ); under a 작업 it is all ㆍ.
 */
export function workReport(sources: Source[], periods: [Period, Period], settings: Pick<WorkReportSettings, 'order' | 'dates'>, items: (cardId: number) => ReportItem[]): Task[] {
  const tasks: Task[] = [];
  const seen = new Set<number>();
  const line = (key: string | null, mark: Line['mark'], text: string, auto = ''): Line => {
    const written = key ? settings.dates[key] : undefined;
    return { key, mark, text, auto, date: written ?? auto };
  };
  /** What a body says, for the period `side` (0: 실적, 1: 계획). */
  const said = (cardId: number, side: number, p: Period, isTask: boolean) =>
    items(cardId)
      .map((it, n) => ({ it, n }))
      .filter(({ it }) => it.done !== (side === 0 ? false : true))
      .map(({ it, n }) => ({ ...line(`c${cardId}i${n}@${p.from}`, isTask && it.depth === 0 ? '-' : 'ㆍ', it.text, it.date ?? ''), done: it.done, ...(it.isDraft && { isDraft: true }) }));

  for (const { board, isRun, cards, columns, onlyOf } of sources) {
    const work = (c: Card): Work => {
      const stage = stageOf(columnsOf(c, columns), c.columnId);
      return { isDone: stage === 'done', isDoing: stage === 'doing', startDate: c.startDate, dueDate: c.dueDate, doneDate: c.doneDate };
    };
    const isOurs = (c: Card) => !onlyOf || (c.assigneeId !== null && onlyOf.includes(c.assigneeId));
    /** The line of a 작업 that is a card, which the page tells apart from the lines of a body. */
    const step = (s: Card, p: Period): Line => ({ ...line(`c${s.id}@${p.from}`, '-', s.title, dateIn(work(s), p)), card: { boardId: board.id, number: s.number, ...(s.from && { fromBoardId: s.from.boardId }) } });
    const fresh = cards.filter((c) => !seen.has(c.id));
    fresh.forEach((c) => seen.add(c.id));

    if (isRun) {
      const steps = fresh.filter((c) => c.parentId === null && isOurs(c));
      if (!steps.length) continue;
      const all = steps.map(work);
      const isDone = all.every((w) => w.isDone);
      const latest = (days: (string | null)[]) => days.filter((d) => d !== null).sort().at(-1) ?? null;
      const whole: Work = {
        isDone,
        isDoing: all.some((w) => w.isDoing || w.isDone),
        startDate: all.map((w) => w.startDate).filter((d) => d !== null).sort()[0] ?? null,
        dueDate: latest(all.map((w) => w.dueDate)),
        doneDate: isDone ? latest(all.map((w) => w.doneDate)) : null,
      };
      const key = `b${board.id}`;
      const sides = periods.map((p, side) => {
        const shown = steps.filter((s) => isIn(work(s), p));
        if (!shown.length && !isIn(whole, p)) return [];
        return [line(`${key}@${p.from}`, '◇', board.name, dateIn(whole, p)), ...shown.flatMap((s) => [step(s, p), ...said(s.id, side, p, false)])];
      }) as Task['sides'];
      if (sides.some((s) => s.length)) tasks.push({ key, boardId: board.id, sides, who: [...new Set(steps.map((s) => s.assigneeId).filter((id) => id !== null))] });
      continue;
    }

    // On someone's own board, a subtask given to them whose card is elsewhere stands as a 과제 of its own.
    const isTop = (c: Card) => c.parentId === null || !cards.some((p) => p.id === c.parentId);
    for (const card of fresh.filter(isTop)) {
      const subs = cards.filter((s) => s.parentId === card.id && isOurs(s));
      if (!isOurs(card) && !subs.length) continue;
      const key = `c${card.id}`;
      // A card not yet done that still has 계획 in its list goes on into the second period, whatever its dates say.
      const hasPlans = !work(card).isDone && items(card.id).some((it) => it.done === false);
      const sides = periods.map((p, side) => {
        const shown = subs.filter((s) => isIn(work(s), p));
        if (!shown.length && !isIn(work(card), p) && !(side === 1 && hasPlans)) return [];
        return [
          line(`${key}@${p.from}`, '◇', card.title, dateIn(work(card), p)),
          ...said(card.id, side, p, true),
          ...shown.flatMap((s) => [step(s, p), ...said(s.id, side, p, false)]),
        ];
      }) as Task['sides'];
      const shownSubs = subs.filter((s) => periods.some((p) => isIn(work(s), p)));
      const who = [card.assigneeId, ...shownSubs.map((s) => s.assigneeId)].filter((id) => id !== null);
      if (sides.some((s) => s.length)) tasks.push({ key, boardId: board.id, sides, who: [...new Set(who)] });
    }
  }

  const rank = (t: Task) => {
    const at = settings.order.indexOf(t.key);
    return at < 0 ? settings.order.length : at;
  };
  return tasks.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map(({ t }) => t);
}

/** The order after a 과제 is moved by one, up (-1) or down (1), among those shown. */
export function moved(tasks: Task[], key: string, by: -1 | 1): string[] {
  const keys = tasks.map((t) => t.key);
  const at = keys.indexOf(key);
  const to = at + by;
  if (at < 0 || to < 0 || to >= keys.length) return keys;
  [keys[at], keys[to]] = [keys[to], keys[at]];
  return keys;
}

const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[ch]};`);

/** The words of a line, marked and indented as the form has them. */
export const lineText = (l: Line) => (l.mark === '◇' ? `◇ ${l.text}` : l.mark === '-' ? ` - ${l.text}` : `   ㆍ ${l.text}`);

/**
 * The report as a table for the clipboard, in what 한글 takes from it: styles and widths written on each cell, the
 * team's name in one cell down the side, a letter to a line, and each line of a 과제 in a row of its own, so that
 * 완료일정 stays beside what it is said of. As in the form, lines run only between the columns: the 과제 are set apart
 * by an empty row, and the team's part is closed below.
 */
export function workReportHtml(team: string, periods: [Period, Period], tasks: Task[], nameOf: (id: number) => string): string {
  const font = "font-family:'맑은 고딕','Malgun Gothic',sans-serif;font-size:10pt";
  const edge = '1px solid #000';
  const cell = (style: string) => `style="${font};border-left:${edge};border-right:${edge};padding:1px 6px;vertical-align:top;${style}"`;
  const head = `${font};border:${edge};padding:4px 6px;background:#d9d9d9;font-weight:bold;text-align:center;vertical-align:middle`;
  // On the cells themselves, as 한글 does not read <col>; and what is short is kept on one line.
  const widths = [4, 35, 9, 35, 9, 8];
  const short = 'white-space:nowrap;';
  const heightOf = (t: Task) => Math.max(1, ...t.sides.map((s) => s.length));
  const total = tasks.reduce((n, t) => n + heightOf(t), 0) + Math.max(0, tasks.length - 1);
  const rows: string[] = [];
  tasks.forEach((task, ti) => {
    const height = heightOf(task);
    const isLast = ti === tasks.length - 1;
    if (ti > 0) rows.push(`<tr>${Array.from({ length: 5 }, () => `<td ${cell('')}>&nbsp;</td>`).join('')}</tr>`);
    for (let i = 0; i < height; i++) {
      const bottom = isLast && i === height - 1 ? `border-bottom:${edge};` : '';
      const cells: string[] = [];
      if (ti === 0 && i === 0) {
        cells.push(`<td rowspan="${total}" ${cell(`border:${edge};text-align:center;vertical-align:middle;font-weight:bold`)}>${[...team.replace(/\s+/g, '')].map(escape).join('<br>')}</td>`);
      }
      for (const side of task.sides) {
        const l = side[i];
        const indent = !l ? 0 : l.mark === '◇' ? 0 : l.mark === '-' ? 10 : 22;
        const weight = l?.mark === '◇' ? 'font-weight:bold;' : '';
        cells.push(`<td ${cell(`${bottom}text-align:left;padding-left:${6 + indent}px;${weight}`)}>${l ? escape(lineText(l).trim()) : ''}</td>`);
        cells.push(`<td ${cell(`${bottom}${short}text-align:center`)}>${l?.date ? escape(l.date) : ''}</td>`);
      }
      if (i === 0) cells.push(`<td rowspan="${height}" ${cell(`${isLast ? `border-bottom:${edge};` : ''}${short}text-align:center`)}>${task.who.map((id) => escape(nameOf(id))).join('<br>')}</td>`);
      rows.push(`<tr>${cells.join('')}</tr>`);
    }
  });
  const heads = ['', periodHead(periods[0]), '완료일정', periodHead(periods[1]), '완료일정', '담당'];
  return `<table width="100%" style="border-collapse:collapse;width:100%"><tr>${heads.map((h, i) => `<td width="${widths[i]}%" style="${head};width:${widths[i]}%;${i === 1 || i === 3 ? '' : short}">${escape(h)}</td>`).join('')}</tr>${rows.join('')}</table>`;
}

/** The same as plain text, a tab between cells, for where HTML is not taken. */
export function workReportText(periods: [Period, Period], tasks: Task[], nameOf: (id: number) => string): string {
  const lines = [['', periodHead(periods[0]), '완료일정', periodHead(periods[1]), '완료일정', '담당'].join('\t')];
  tasks.forEach((task, ti) => {
    if (ti > 0) lines.push('');
    const height = Math.max(1, ...task.sides.map((s) => s.length));
    for (let i = 0; i < height; i++) {
      const cells = [''];
      for (const side of task.sides) cells.push(side[i] ? lineText(side[i]).trim() : '', side[i]?.date ?? '');
      cells.push(i === 0 ? task.who.map(nameOf).join(', ') : '');
      lines.push(cells.join('\t'));
    }
  });
  return lines.join('\n');
}
