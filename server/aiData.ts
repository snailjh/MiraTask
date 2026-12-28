import { people } from '../shared/aiText.ts';
import { stageOf } from '../shared/format.ts';
import type { BoardDetail, Card, Given, Guide, User } from '../shared/types.ts';
import type { Core } from './core.ts';
import type { AsUser } from './summaries.ts';

/**
 * What the AI may read of Mira Task, always as someone: only what that person may see. Plain data here; how it is put
 * into words is in shared/aiText.ts. The calls take who reads and what, so that they can be offered as tools one day.
 */

export type Seen = Card | Given;

/**
 * A board as someone sees it: its cards and those of it that they gave to others, its people and its guide, and where
 * each card is. Null when they may not see it. `asker`: who is to be marked as asking now.
 */
export async function seeBoard(as: AsUser, userId: number, boardId: number, asker?: number) {
  const [data, users, guide] = await Promise.all([
    as<BoardDetail>(userId, `/api/boards/${boardId}`),
    as<User[]>(userId, '/api/users'),
    as<Guide>(userId, `/api/boards/${boardId}/guide`),
  ]);
  const me = users?.find((u) => u.id === userId);
  if (!data || !users || !me) return null;
  const cards: Seen[] = [...data.cards, ...(data.given ?? []).filter((g) => !data.cards.some((c) => c.id === g.id))];
  const columnsOf = (c: Seen) => ('columns' in c ? c.columns : data.columns);
  const stage = (c: Seen) => stageOf(columnsOf(c), c.columnId);
  return { data, users, me, guide, cards, columnsOf, stage, byId: new Map(cards.map((c) => [c.id, c])), people: people(users, asker) };
}
export type SeenBoard = NonNullable<Awaited<ReturnType<typeof seeBoard>>>;

export interface Texts {
  body: string;
  comments: { id: number; user_id: number; body: string; created_at: string }[];
  files: { name: string; text: string }[];
}

/** What is written in some of the cards of a board that was seen, and in the files attached to them. Others are left out. */
export function textsOf(x: Pick<Core, 'all'>, seen: SeenBoard, wanted: number[]): Map<number, Texts> {
  const texts = new Map<number, Texts>();
  const ids = wanted.filter((id) => seen.byId.has(id));
  if (!ids.length) return texts;
  const marks = ids.map(() => '?').join();
  for (const r of x.all(`SELECT id, body_text FROM cards WHERE id IN (${marks})`, ...ids)) texts.set(r.id, { body: r.body_text, comments: [], files: [] });
  for (const r of x.all(`SELECT id, card_id, user_id, body, created_at FROM comments WHERE card_id IN (${marks}) ORDER BY id`, ...ids)) texts.get(r.card_id)?.comments.push(r as Texts['comments'][number]);
  for (const r of x.all(`SELECT f.card_id, f.name, COALESCE(t.text, '') AS text FROM files f LEFT JOIN file_texts t ON t.file_id = f.id WHERE f.card_id IN (${marks}) ORDER BY f.rowid`, ...ids)) {
    texts.get(r.card_id)?.files.push({ name: r.name, text: r.text });
  }
  return texts;
}
