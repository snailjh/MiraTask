// What of the record of 오메가 (omega.ts) one may see: always by the rights of now.
import { seenBoard, seenCards } from './access.ts';
import { flat } from '../shared/aiText.ts';
import { formatDay, PRIORITY_NAMES } from '../shared/format.ts';
import type { Priority } from '../shared/types.ts';
import type { WorldEvent } from './omega.ts';

/** A change, with when its card was made and by whom, as written down, and who has it now, where it is still there. */
export type Seen = WorldEvent & { card_made_at: string | null; card_made_by: number | null; card_assignee: number | null };

type Reader = { all: <T>(sql: string, ...args: unknown[]) => T[] };

/**
 * The changes from `from` up to `to` (moments, as kept) that the user may see now: of a card they see, or, of a card that
 * is no more or of who is in a board, of a board they see. Never of the manual's board nor of a closed one. Latest first.
 */
export function changesSeen(x: Reader, userId: number, from: string, to: string, cardIds?: number[]): Seen[] {
  const cards = seenCards(userId);
  const only = cardIds ? `AND e.card_id IN (${cardIds.map(() => '?').join(', ') || 'NULL'})` : '';
  return x.all<Seen>(
    `SELECT e.*, b.name AS board, m.at AS card_made_at, m.actor_id AS card_made_by, c.assignee_id AS card_assignee FROM world_events e JOIN boards b ON b.id = e.board_id LEFT JOIN cards c ON c.id = e.card_id
       LEFT JOIN world_events m ON m.card_id = e.card_id AND m.kind = 'card' AND m.action = 'made'
     WHERE e.at >= ? AND e.at < ? ${only} AND b.manual IS NULL AND b.closed_at IS NULL
       AND ((c.id IS NOT NULL AND ${cards.sql}) OR (c.id IS NULL AND b.personal_of IS NULL AND ${seenBoard('b')}))
     ORDER BY e.id DESC`,
    from, to, ...(cardIds ?? []), ...cards.args, userId,
  );
}

/** A change that came with the card being made, as its person given at once: part of making it. */
const MADE_WITH = 5_000;
const ROLES: Record<string, string> = { owner: '오너', member: '멤버', viewer: '보기 전용' };
const quoted = (v: string | null, empty = '없음') => (v === null || v === '' ? empty : `'${flat(v)}'`);
const fromTo = (a: string, b: string) => `${a}에서 ${b}(으)로`;

/**
 * A change as it is told: what was done, said after who did it, and what it was and became; for whom it was, of who is
 * in a board. Null for what is told from the world otherwise (made, deleted, comments), for the AI's labels, and for what
 * came with making a card or a board.
 */
export function toldOf(e: Seen): { doing: string; change: string; subject?: number | null } | null {
  if (e.card_id !== null && e.card_made_at && e.actor_id === e.card_made_by && Date.parse(e.at) - Date.parse(e.card_made_at) < MADE_WITH) return null;
  if (e.kind === 'card') {
    const value = (v: string | null) => (e.field === 'due' ? (v ? formatDay(v) : '없음') : e.field === 'priority' ? (v ? PRIORITY_NAMES[v as Priority] ?? v : '없음') : quoted(v));
    const doing = e.action === 'done' ? '완료로 옮김' : e.action === 'reopened' ? '완료에서 되돌림' : e.action === 'moved' ? '다른 열로 옮김'
      : e.action === 'changed' ? ({ title: '제목을 바꿈', due: '마감을 바꿈', priority: '우선순위를 바꿈', assignee: '담당자를 바꿈', board: '다른 보드로 옮김' } as Record<string, string>)[e.field ?? ''] : undefined;
    return doing ? { doing, change: fromTo(value(e.before), value(e.after)) } : null;
  }
  if (e.kind === 'label' && e.by !== 'ai') return { doing: e.action === 'added' ? '라벨을 붙임' : '라벨을 뗌', change: quoted(e.after ?? e.before) };
  if (e.kind === 'member') {
    if (e.action === 'added' && e.after === 'owner' && e.user_id === e.actor_id) return null; // who made a board, in it as it is made
    const role = (r: string | null) => (r ? ROLES[r] ?? r : '없음');
    return { doing: '보드 멤버를 바꿈', subject: e.user_id, change: fromTo(role(e.before), role(e.after)) };
  }
  return null;
}
