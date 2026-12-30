import { daysUntil } from '../shared/format.ts';
import type { Core } from './core.ts';
import type { Seen as SeenCard } from './aiData.ts';
import { changesSeen } from './omegaRead.ts';

/**
 * How alive the cards of a board are now, which Mira reads first when a question names none of them: a board of many
 * cards is more than she can read, and what moved of late is what one is asking about when one asks how things stand.
 * Counted by the code from what the world kept: the changes and comments 오메가 wrote down, the cards one asked Mira of,
 * and the due dates near; the older a sign, the less it counts.
 */

/** The days a sign is looked back for. */
export const RECENT_DAYS = 7;
/** The days in which a sign loses half of what it counts. */
const HALF = 3;
/** What follows making a card at once, as the person given it then: part of making it, as in omegaRead.ts. */
const MADE_WITH = 5_000;
const DAY = 86_400_000;
/** How many of the most alive cards are told of. */
export const ACTIVE = 5;

export interface Active {
  score: number;
  /** Why, as the AI is told it: '댓글 2개 (3일 전)'. */
  why: string[];
  /** When it last moved. */
  at: string;
}

const CHANGED: Record<string, string> = { title: '제목', due: '마감', priority: '우선순위', assignee: '담당자', board: '보드' };

/** The start of the day of a moment, where the server is. */
const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** '오늘', '어제', '3일 전', by the days of the calendar. */
export function agoText(at: string, now = Date.now()): string {
  const days = Math.round((dayOf(now) - dayOf(Date.parse(at))) / DAY);
  return days <= 0 ? '오늘' : days === 1 ? '어제' : `${days}일 전`;
}

/**
 * The cards of `cards` that moved in the last days, by how alive they are, as `userId` may see them. Talks with Mira count
 * only when `talks`, as one keeps them, and only those of the days before: what one asks today does not move the cards
 * one asks of again today, so that the same question finds the world as it was. Due dates near add to a card that
 * moved, never make one alive alone.
 */
export function activationOf(x: Pick<Core, 'all'>, userId: number, boardId: number, cards: SeenCard[], isDone: (c: SeenCard) => boolean, talks: boolean, now = Date.now()): Map<number, Active> {
  const since = new Date(now - RECENT_DAYS * DAY).toISOString();
  const weight = (at: string) => 0.5 ** ((now - Date.parse(at)) / DAY / HALF);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const signs = new Map<number, { score: number; comments: string[]; changed: Set<string>; changedAt: string[]; asked: string[]; at: string }>();
  const of = (id: number) => signs.get(id) ?? signs.set(id, { score: 0, comments: [], changed: new Set(), changedAt: [], asked: [], at: '' }).get(id)!;
  const seen = (id: number, at: string) => {
    const s = of(id);
    if (at > s.at) s.at = at;
    return s;
  };
  if (cards.length) {
    for (const e of changesSeen(x, userId, since, '9999', cards.map((c) => c.id))) {
      if (e.card_id === null || !byId.has(e.card_id)) continue;
      if (e.kind === 'card' && e.action === 'made') continue;
      if (e.card_made_at && Date.parse(e.at) - Date.parse(e.card_made_at) < MADE_WITH) continue;
      const s = seen(e.card_id, e.at);
      s.score += weight(e.at);
      if (e.kind === 'comment' && e.action === 'made') s.comments.push(e.at);
      else {
        s.changed.add(e.kind === 'card' ? (e.action === 'done' ? '완료' : e.action === 'moved' || e.action === 'reopened' ? '열' : CHANGED[e.field ?? ''] ?? '내용') : e.kind === 'label' ? '라벨' : '내용');
        s.changedAt.push(e.at);
      }
    }
  }
  if (talks) {
    const rows = x.all<{ at: string; cards: string }>('SELECT at, cards FROM mira_talks WHERE user_id = ? AND board_id = ? AND at >= ? AND at < ? ORDER BY id DESC LIMIT 50',
      userId, boardId, since, new Date(dayOf(now)).toISOString());
    for (const r of rows) {
      for (const id of (JSON.parse(r.cards) as number[]).filter((id) => byId.has(id))) {
        const s = seen(id, r.at);
        s.score += weight(r.at) / 2;
        s.asked.push(r.at);
      }
    }
  }
  const latest = (ats: string[]) => ats.reduce((a, b) => (a > b ? a : b));
  const active = new Map<number, Active>();
  for (const [id, s] of signs) {
    const c = byId.get(id)!;
    const near = !isDone(c) && c.dueDate ? daysUntil(c.dueDate) : null;
    const why = [
      s.comments.length && `댓글 ${s.comments.length}개 (${agoText(latest(s.comments), now)})`,
      s.changed.size && `${[...s.changed].join('·')} 바뀜 (${agoText(latest(s.changedAt), now)})`,
      s.asked.length && `미라에게 물어본 카드 (${agoText(latest(s.asked), now)})`,
      near !== null && near < 0 && `마감 ${-near}일 지남`,
      near !== null && near >= 0 && near <= 3 && (near === 0 ? '오늘 마감' : `마감 ${near}일 남음`),
    ].filter((w): w is string => !!w);
    active.set(id, { score: s.score + (near !== null && near <= 3 ? 0.5 : 0), why, at: s.at });
  }
  return new Map([...active].toSorted((a, b) => b[1].score - a[1].score || b[1].at.localeCompare(a[1].at)));
}

/** The most alive cards as the AI reads them, or '' when nothing moved. */
export function activeText(active: Map<number, Active>, line: (id: number) => string): string {
  const top = [...active].slice(0, ACTIVE);
  if (!top.length) return '';
  return [`# 요즘 움직인 카드 (최근 ${RECENT_DAYS}일의 기록, 댓글, 미라와의 대화로 센 것, 많이 움직인 것부터)`, ...top.map(([id, a]) => `- ${line(id)} — ${a.why.join(', ')}`)].join('\n');
}
