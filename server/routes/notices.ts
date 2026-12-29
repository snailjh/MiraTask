import { z } from 'zod';
import { findMentions } from '../../shared/mentions.ts';
import type { Notice } from '../../shared/types.ts';
import { seenCards } from '../access.ts';
import { type App, COMMENT_GONE, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import { text } from '../schemas.ts';
import type { Agents } from '../agent.ts';

/** Comments, and what people are told of. */
export function noticeRoutes(app: App, x: Ctx, agents: Agents) {
  const { db, all, run, insert, emit, emitNotices, now, body, row, rowOf, nameOf, cardRow, cardOf, touch, notify, mentioned, isSuperId, isClosed, CLOSED, isManual, MANUAL, allowed } = x;

  // ---- Comments ----

  app.post('/api/cards/:id/comments', async (c) => {
    const card = cardRow(c, 'see');
    if (isManual(card.board_id)) throw fail(403, MANUAL);
    if (isClosed(card.board_id)) throw fail(403, CLOSED);
    const p = await body(c, z.object({ body: text(10_000) }));
    const userId = c.get('user').id;
    const id = tx(db, () => {
      const commentId = insert('INSERT INTO comments (card_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', card.id, userId, p.body, now());
      const named = mentioned(p.body);
      for (const to of named.keys()) notify(to, userId, card.id, 'comment', commentId);
      // Who asked this person for something on this card hears of the answer, and then the other way round.
      const asked = all("SELECT DISTINCT actor_id FROM notices WHERE user_id = ? AND card_id = ? AND kind <> 'ready'", userId, card.id);
      const waiting = new Set(asked.map((r) => r.actor_id as number));
      if (card.assignee_id === userId) waiting.add(card.created_by); // who left the card to this person
      for (const to of waiting) if (!named.has(to)) notify(to, userId, card.id, 'reply', commentId);
      // Answering on the card is being done with what was said there to the one answering.
      run("UPDATE notices SET is_read = 1, is_done = 1 WHERE user_id = ? AND card_id = ? AND is_done = 0 AND kind <> 'ready'", userId, card.id);
      touch(card.id);
      return commentId;
    });
    emitNotices(userId);
    emit({ type: 'board', boardId: card.board_id });
    agents.heard(card.id, userId, id, p.body); // an AI called by name answers there, in a while
    x.webhooks.card(c, 'comment.created', card.id, { comment: { id, body: p.body } });
    return c.json({ id }, 201);
  });

  app.delete('/api/comments/:id', (c) => {
    const m = row(c, 'comments', COMMENT_GONE);
    // Only on a card the user still sees: who is no longer on its board has nothing there to take back.
    allowed(cardOf(m), c, 'see', COMMENT_GONE);
    // A 슈퍼관리자 may take away any on a team board, as what should not have been written there, a closed one too.
    const isRuled = isSuperId(c.get('user').id) && !rowOf('boards', cardOf(m).board_id)!.personal_of;
    if (m.user_id !== c.get('user').id && !isRuled) throw fail(403, '내가 쓴 댓글만 삭제할 수 있습니다.');
    // On a closed board nobody comments, nor takes a comment back.
    if (!isRuled && isClosed(cardOf(m).board_id)) throw fail(403, CLOSED);
    const told = all('SELECT user_id FROM notices WHERE comment_id = ?', m.id);
    run('DELETE FROM comments WHERE id = ?', m.id);
    told.forEach((n) => emitNotices(n.user_id));
    emit({ type: 'board', boardId: cardOf(m).board_id });
    return c.json({ ok: true });
  });

  // ---- Notices ----

  /** When notices are let go: those left undone so long are done, and those done long ago are deleted. */
  const NOTICE_DONE_DAYS = 60;
  const NOTICE_KEPT_DAYS = 180;
  /** The most notices still to be done that are shown; the rest wait until those are done. */
  const NOTICES_SHOWN = 200;
  /** Those of one user, when they look at them. */
  const tidyNotices = (userId: number) => {
    const before = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    run('UPDATE notices SET is_read = 1, is_done = 1 WHERE user_id = ? AND is_done = 0 AND created_at < ?', userId, before(NOTICE_DONE_DAYS));
    run('DELETE FROM notices WHERE user_id = ? AND is_done = 1 AND created_at < ?', userId, before(NOTICE_KEPT_DAYS));
  };

  app.get('/api/notices', (c) => {
    const me = c.get('user');
    tidyNotices(me.id);
    return c.json<Notice[]>(
      all(
        `SELECT n.*, c.number, c.title, c.body_text, c.board_id, b.name AS board_name, b.personal_of, m.body AS comment
         FROM notices n JOIN cards c ON c.id = n.card_id JOIN boards b ON b.id = c.board_id LEFT JOIN comments m ON m.id = n.comment_id
         WHERE n.user_id = ? AND (n.id IN (SELECT id FROM notices WHERE user_id = ? AND is_done = 0 ORDER BY id DESC LIMIT ${NOTICES_SHOWN})
             OR n.id IN (SELECT id FROM notices WHERE user_id = ? AND is_read = 1 ORDER BY id DESC LIMIT 50))
           AND ${seenCards(me.id).sql}
         ORDER BY n.id DESC`,
        me.id, me.id, me.id, ...seenCards(me.id).args,
      ).map((r) => {
        const line = () => r.body_text.split('\n').findLast((l: string) => findMentions(l, [me]).length) ?? '';
        return {
          id: r.id,
          kind: r.kind,
          actorId: r.actor_id,
          cardId: r.card_id,
          cardNumber: r.number,
          cardTitle: r.title,
          boardId: r.board_id,
          boardName: nameOf({ name: r.board_name, personal_of: r.personal_of }, c.get('user').id),
          text: (r.comment_id ? r.comment : r.kind === 'body' ? line() : '').slice(0, 300),
          isRead: !!r.is_read,
          isDone: !!r.is_done,
          createdAt: r.created_at,
        };
      }),
    );
  });

  /** Marks one notice as read, those about one card, or all of them. With `isDone` the user is also done with them. */
  app.post('/api/notices/read', async (c) => {
    const p = await body(c, z.object({ id: z.number().int().optional(), cardId: z.number().int().optional(), isDone: z.boolean().optional() }));
    const [me, id, cardId] = [c.get('user').id, p.id ?? null, p.cardId ?? null];
    run(
      `UPDATE notices SET is_read = 1${p.isDone ? ', is_done = 1' : ''} WHERE user_id = ? AND ${p.isDone ? 'is_done' : 'is_read'} = 0 AND id = ifnull(?, id) AND card_id = ifnull(?, card_id)`,
      me, id, cardId,
    );
    emitNotices(me);
    return c.json({ ok: true });
  });

}
