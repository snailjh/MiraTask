import * as Y from 'yjs';
import { findMentions } from '../shared/mentions.ts';
import type { Ctx } from './ctx.ts';

/** How many Yjs clients are kept for one person on one page: a page opened again is a new one. */
const MAX_CLIENTS = 200;

/**
 * What is kept of a page written by many at once: its state as Yjs has it, from the last time it was put together,
 * and the changes after. The body as JSON in cards.description is what the rest of Mira reads, and the open pages
 * save it as they go on.
 */
export function sharedBodyOf(x: Pick<Ctx, 'get' | 'all'>, cardId: number): Uint8Array | null {
  const base = x.get<{ state: Uint8Array }>('SELECT state FROM card_ydocs WHERE card_id = ?', cardId);
  if (!base) return null;
  const changes = x.all<{ data: Uint8Array }>('SELECT data FROM card_yupdates WHERE card_id = ? ORDER BY id', cardId).map((r) => r.data);
  return changes.length ? Y.mergeUpdates([base.state, ...changes]) : base.state;
}

/** The session of the shared state of a page, or null when it has none. */
export const sessionOf = (x: Pick<Ctx, 'get'>, cardId: number) => x.get<{ session: string }>('SELECT session FROM card_ydocs WHERE card_id = ?', cardId)?.session ?? null;

/**
 * Lets go of the shared state of a page, when its body was changed another way: a version put back, the API, an
 * import, or a move to a board of tasks. Pages open on it start again from the body as it is now.
 */
export function dropSharedBody(x: Pick<Ctx, 'run' | 'listeners'>, cardId: number) {
  const gone = Number(x.run('DELETE FROM card_ydocs WHERE card_id = ?', cardId).changes);
  x.run('DELETE FROM card_yupdates WHERE card_id = ?', cardId);
  x.run('DELETE FROM card_ywriters WHERE card_id = ?', cardId);
  if (gone) x.listeners.forEach((_, send) => send({ type: 'collab-reset', cardId }));
}

/**
 * Keeps that someone wrote on a page, and the Yjs clients of what they wrote, to tell who wrote what. A client is
 * the one's who first sent a change of it: nobody takes over another's.
 */
export function noteWriter(x: Pick<Ctx, 'get' | 'all' | 'run' | 'now'>, cardId: number, userId: number, update: Uint8Array) {
  const taken = new Set(
    x.all<{ clients: string }>('SELECT clients FROM card_ywriters WHERE card_id = ? AND user_id != ?', cardId, userId)
      .flatMap((r) => JSON.parse(r.clients) as number[]),
  );
  const had = x.get<{ clients: string }>('SELECT clients FROM card_ywriters WHERE card_id = ? AND user_id = ?', cardId, userId);
  const mine = new Set(had ? (JSON.parse(had.clients) as number[]) : []);
  for (const struct of Y.decodeUpdate(update).structs) if (!taken.has(struct.id.client)) mine.add(struct.id.client);
  x.run(
    'INSERT INTO card_ywriters (card_id, user_id, clients, wrote_at) VALUES (?, ?, ?, ?) ON CONFLICT (card_id, user_id) DO UPDATE SET clients = excluded.clients, wrote_at = excluded.wrote_at',
    cardId, userId, JSON.stringify([...mine].slice(-MAX_CLIENTS)), x.now(),
  );
}

/** Who wrote on a page since a time, the latest first. */
export const writersSince = (x: Pick<Ctx, 'all'>, cardId: number, since: string) =>
  x.all<{ user_id: number }>('SELECT user_id FROM card_ywriters WHERE card_id = ? AND wrote_at >= ? ORDER BY wrote_at DESC', cardId, since).map((r) => r.user_id);

/**
 * Who wrote the mentions of each person on a page written by many, as Yjs knows from whose client each @ came, the
 * one who wrote last first. Whoever saves the page saves what the others wrote too, so it is not by them.
 */
export function mentionAuthors(x: Pick<Ctx, 'get' | 'all'>, cardId: number, people: { id: number; name: string }[]): Map<number, number[]> {
  const authors = new Map<number, number[]>();
  const state = sharedBodyOf(x, cardId);
  if (!state || !people.length) return authors;
  const rows = x.all<{ user_id: number; clients: string }>('SELECT user_id, clients FROM card_ywriters WHERE card_id = ? ORDER BY wrote_at DESC', cardId);
  const order = new Map(rows.map((r, i) => [r.user_id, i]));
  const owner = new Map<number, number>();
  for (const r of rows) for (const client of JSON.parse(r.clients) as number[]) owner.set(client, r.user_id);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const read = (text: Y.XmlText) => {
    let words = '';
    const clients: number[] = [];
    for (let item = text._start; item; item = item.right) {
      if (item.deleted || !(item.content instanceof Y.ContentString)) continue;
      words += item.content.str;
      for (let i = 0; i < item.content.str.length; i++) clients.push(item.id.client);
    }
    for (const m of findMentions(words, people)) {
      const by = owner.get(clients[m.from]);
      if (by === undefined) continue;
      for (const p of m.people) authors.set(p.id, [...new Set([...(authors.get(p.id) ?? []), by])]);
    }
  };
  const walk = (type: Y.XmlFragment | Y.XmlElement) => {
    for (const child of type.toArray()) {
      if (child instanceof Y.XmlText) read(child);
      else if (child instanceof Y.XmlElement) walk(child);
    }
  };
  walk(doc.getXmlFragment('default'));
  doc.destroy();
  for (const by of authors.values()) by.sort((a, b) => order.get(a)! - order.get(b)!);
  return authors;
}
