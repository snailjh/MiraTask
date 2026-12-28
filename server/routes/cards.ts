import { z } from 'zod';
import { localDay } from '../../shared/dates.ts';
import { placeNextTo } from '../../shared/order.ts';
import { waitText } from '../../shared/process.ts';
import { picturesIn, type RichNode, withoutFile } from '../../shared/richText.ts';
import { type Assignment, type CardDetail, type CardNote, stageOf, type Version } from '../../shared/types.ts';
import type { Context } from 'hono';
import { type App, PARENT_GONE, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import type { BoardRow, CardRow, FileRow, VersionRow } from '../rows.ts';
import { cardPatch, neighbor, text } from '../schemas.ts';
import { shorten } from '../text.ts';
import { isDocs, lastPage, liftPagesUnder } from './pages.ts';
import { dropSharedBody } from '../collab.ts';

/** Cards, their versions, and moving them. */
export function cardRoutes(app: App, x: Ctx) {
  const { db, get, all, rowOf, run, insert, emit, now, sweepFiles, patch, body, toFile, boardRow, sees, allowed, cardRow, cardOf, mayAddTo, seenBoardRow, viewsOnly, versionRow, unfinishedBefore, columnsOf, cardsOnOwn, stepsOf, changeProcess, lastPlace, noteWork, touch, updateCard, mayBeGiven, stepsAfter, tellNext, webhooks, ownBoardRow, audit, isClosed, toTrash } = x;
  app.post('/api/boards/:id/cards', async (c) => {
    const b = boardRow(c);
    const { pageParentId, ...p } = await body(c, cardPatch.extend({ columnId: z.number().int(), title: text(300), pageParentId: z.number().int().nullable().optional() }));
    mayAddTo(b, p.parentId, c);
    const me = c.get('user').id;
    const isPage = b.kind === 'docs';
    if (isPage && p.parentId) throw fail(400, '문서 보드에는 하위 작업이 없습니다. 하위 페이지로 만들어 주세요.');
    if (!isPage && pageParentId) throw fail(400, '하위 페이지는 문서 보드에만 있습니다.');
    if (isPage && pageParentId && !get('SELECT 1 FROM cards WHERE id = ? AND board_id = ?', pageParentId, b.id)) throw fail(400, '상위 페이지를 찾을 수 없습니다.');
    const card = tx(db, () => {
      const place = isPage ? lastPage(x, b.id, pageParentId ?? null) : 0;
      if (!get('SELECT 1 FROM columns WHERE id = ? AND board_id = ?', p.columnId, b.id)) {
        throw fail(400, '컬럼을 찾을 수 없습니다.');
      }
      const { next_number: number } = get(
        'UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS next_number',
        b.id,
      )!;
      const id = insert(
        `INSERT INTO cards (board_id, column_id, number, title, start_date, position, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        b.id, p.columnId, number, p.title, localDay(), lastPlace(null, p.columnId), c.get('user').id, now(),
      );
      // A card belongs to someone from the start: to who makes it, unless they give it to another. A page to nobody:
      // everyone on its board writes it.
      if (isPage) run('UPDATE cards SET page_parent_id = ?, page_position = ? WHERE id = ?', pageParentId ?? null, place, id);
      updateCard(id, b.id, { ...p, assigneeId: isPage ? null : p.assigneeId === undefined ? me : p.assigneeId }, me);
      const [first] = columnsOf(b.id);
      if (p.columnId !== first.id) noteWork(id, first.id);
      return { id, number };
    });
    emit({ type: 'board', boardId: b.id });
    webhooks.card(c, 'card.created', card.id);
    return c.json(card, 201);
  });

  /** What is written in some cards, in short, for the AI to sum up. */
  app.get('/api/card-notes', (c) =>
    c.json<CardNote[]>(
      (c.req.query('ids') ?? '').split(',').slice(0, 20).flatMap((id) => {
        const card = get<Pick<CardRow, 'id' | 'board_id' | 'parent_id' | 'assignee_id' | 'body_text'>>('SELECT id, board_id, parent_id, assignee_id, body_text FROM cards WHERE id = ?', Number(id) || 0);
        if (!card || !sees(card, c.get('user').id)) return [];
        const comments = all('SELECT user_id, body FROM comments WHERE card_id = ? ORDER BY id DESC LIMIT 2', card.id).reverse();
        return [{
          id: card.id,
          body: shorten(card.body_text, 0, 350),
          comments: comments.map((m) => ({ userId: m.user_id, text: shorten(m.body, 0, 150) })),
        }];
      }),
    ),
  );

  app.get('/api/cards/:id', (c) => {
    const r = cardRow(c, 'see');
    const archived = all('SELECT id, user_id, saved_at FROM document_versions WHERE card_id = ? ORDER BY id DESC', r.id);
    return c.json<CardDetail>({
      id: r.id,
      description: r.description ? JSON.parse(r.description) : null,
      createdAt: r.created_at,
      comments: all('SELECT * FROM comments WHERE card_id = ? ORDER BY id', r.id).map((m) => ({
        id: m.id, userId: m.user_id, body: m.body, createdAt: m.created_at,
      })),
      files: all<FileRow>('SELECT * FROM files WHERE card_id = ? ORDER BY rowid', r.id).map(toFile),
      ...(archived.length && { archivedDocuments: archived.map((v) => ({ id: v.id as number, userId: v.user_id as number | null, writers: [], savedAt: v.saved_at as string })) }),
    });
  });

  app.patch('/api/cards/:id', async (c) => {
    const card = cardRow(c, 'see');
    const p = await body(c, cardPatch);
    const { assigneeId, parentId, ...rest } = p;
    if (isDocs(x, card.board_id) && ((assigneeId ?? null) !== null || parentId)) throw fail(400, '문서 페이지에는 담당자와 상위 카드가 없습니다. 페이지 트리에서 옮겨 주세요.');
    if (assigneeId !== undefined) allowed(card, c, 'assign');
    if (parentId !== undefined) allowed(card, c, 'remove');
    if (parentId) allowed(rowOf('cards', parentId), c, 'work', PARENT_GONE);
    if (Object.values(rest).some((v) => v !== undefined)) allowed(card, c, 'work');
    const { shifted } = tx(db, () => {
      const process = p.dueFrom && card.run_id && rowOf('process_runs', card.run_id);
      if (process) changeProcess(process, { steps: stepsOf(process.id).map(({ id }) => ({ id, ...(id === card.id && { from: p.dueFrom }) })), remove: [] }, c.get('user').id);
      return updateCard(card.id, card.board_id, p, c.get('user').id);
    });
    emit({ type: 'board', boardId: card.board_id });
    webhooks.card(c, 'card.updated', card.id, { changes: Object.keys(p).filter((k) => k !== 'collab' && p[k as keyof typeof p] !== undefined) });
    return c.json({ ok: true, shifted });
  });

  /** Newest first. The first one is what the card says now. */
  app.get('/api/cards/:id/versions', (c) =>
    c.json<Version[]>(
      all('SELECT id, user_id, writers, saved_at FROM card_versions WHERE card_id = ? ORDER BY id DESC', cardRow(c, 'see').id)
        .map((v) => ({ id: v.id, userId: v.user_id, writers: JSON.parse(v.writers) as number[], savedAt: v.saved_at })),
    ),
  );

  /** Oldest first. */
  app.get('/api/cards/:id/assignees', (c) =>
    c.json<Assignment[]>(
      all('SELECT * FROM card_assignees WHERE card_id = ? ORDER BY id', cardRow(c, 'see').id)
        .map((a) => ({ id: a.id, userId: a.user_id, actorId: a.actor_id, at: a.created_at })),
    ),
  );

  /** The body of a version, without pictures whose files have been deleted since. */
  function versionBody(version: VersionRow): RichNode | null {
    let doc: RichNode | null = version.description ? JSON.parse(version.description) : null;
    for (const file of doc ? picturesIn(doc) : []) {
      if (doc && !get('SELECT 1 FROM files WHERE id = ?', file)) doc = withoutFile(doc, file);
    }
    return doc;
  }

  app.get('/api/versions/:id', (c) => c.json({ description: versionBody(versionRow(c, 'see')) }));

  /** The body that is replaced stays among the versions. */
  app.post('/api/versions/:id/restore', (c) => {
    const version = versionRow(c, 'work');
    const card = cardOf(version);
    tx(db, () => updateCard(card.id, card.board_id, { description: versionBody(version) }, c.get('user').id, true));
    emit({ type: 'board', boardId: card.board_id });
    webhooks.card(c, 'card.updated', card.id, { changes: ['description'] });
    return c.json({ ok: true });
  });

  app.post('/api/cards/:id/move', async (c) => {
    const card = cardRow(c);
    const p = await body(c, z.object({ columnId: z.number().int(), afterId: neighbor, beforeId: neighbor }));
    const own = get<BoardRow>('SELECT b.* FROM boards b JOIN columns k ON k.board_id = b.id WHERE k.id = ? AND b.personal_of = ?', p.columnId, c.get('user').id);
    tx(db, () => {
      const target = p.columnId;
      if (own && own.id !== card.board_id) {
        // On the user's own board. On the board it is from, it goes to a column that means the same.
        const [there, here] = [columnsOf(own.id), columnsOf(card.board_id)];
        const fits = here.filter((k) => stageOf(here, k.id) === stageOf(there, target));
        const to = fits.find((k) => k.id === card.column_id) ?? fits[0];
        if (!to) throw fail(400, '이 카드의 보드에는 그 상태의 컬럼이 없습니다.');
        p.columnId = to.id;
      }
      if (!get('SELECT 1 FROM columns WHERE id = ? AND board_id = ?', p.columnId, card.board_id)) {
        throw fail(400, '컬럼을 찾을 수 없습니다.');
      }
      if (p.columnId !== card.column_id) {
        // Back to the start is always possible.
        const start = get('SELECT id FROM columns WHERE board_id = ? AND is_done = 0 ORDER BY position LIMIT 1', card.board_id);
        const before = p.columnId === start?.id ? [] : unfinishedBefore(card.id);
        if (before.length) throw fail(409, waitText(before));
        run('UPDATE cards SET column_id = ? WHERE id = ?', p.columnId, card.id);
        noteWork(card.id, card.column_id);
        touch(card.id);
        const isDone = (id: number) => !!get('SELECT is_done FROM columns WHERE id = ?', id)!.is_done;
        if (isDone(p.columnId) !== isDone(card.column_id)) tellNext(stepsAfter(card.id), c.get('user').id, isDone(p.columnId));
      }
      if (own) {
        const guestsThere = cardsOnOwn(own).filter((x) => x.from);
        if (own.id !== card.board_id) {
          if (!guestsThere.some((g) => g.id === card.id)) return; // it was given to someone else in the meantime
          run('DELETE FROM guest_places WHERE card_id = ? AND column_id IN (SELECT id FROM columns WHERE board_id = ?)', card.id, own.id);
          run('INSERT INTO guest_places VALUES (?, ?, 0)', card.id, target);
        } else if (card.parent_id !== null) return;
        const isGuest = new Set(guestsThere.map((g) => g.id));
        // Read again: the place just written above is part of the order.
        const there = cardsOnOwn(own).filter((x) => x.columnId === target && x.parentId === null).map((x) => x.id);
        placeNextTo(there, card.id, p).forEach((id, i) => {
          if (isGuest.has(id)) run('INSERT INTO guest_places VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET position = excluded.position', id, target, i);
          else run('UPDATE cards SET position = ? WHERE id = ?', i, id);
        });
        if (own.id === card.board_id || p.columnId === card.column_id) return;
      }
      if (card.parent_id !== null) return; // a subtask keeps its place within its card
      const ids = all('SELECT id FROM cards WHERE column_id = ? AND parent_id IS NULL ORDER BY position', p.columnId).map(
        (r) => r.id as number,
      );
      placeNextTo(ids, card.id, p).forEach((id, i) => run('UPDATE cards SET position = ? WHERE id = ?', i, id));
    });
    emit({ type: 'board', boardId: card.board_id });
    // Told when it changes column; not when it only changes place in one.
    const from = get('SELECT id, name FROM columns WHERE id = ?', card.column_id);
    if (rowOf('cards', card.id)?.column_id !== card.column_id) webhooks.card(c, 'card.moved', card.id, { from: { column: from } });
    return c.json({ ok: true });
  });

  /** Moves a card to another board, together with its subtasks. A subtask becomes a card of its own there. */
  app.post('/api/cards/:id/board', async (c) => {
    const card = cardRow(c, 'remove');
    const { boardId } = await body(c, z.object({ boardId: z.number().int() }));
    const told = tx(db, () => moveToBoard(c, card, boardId));
    emit({ type: 'board', boardId: card.board_id });
    emit({ type: 'board', boardId });
    told();
    return c.json({ id: card.id, boardId, number: rowOf('cards', card.id)!.number });
  });

  /**
   * Moves a card and its subtasks to another board, in the transaction of who calls. Gives back what tells the
   * webhooks, for once it is all done.
   */
  function moveToBoard(c: Context<Env>, card: CardRow, boardId: number) {
    const before = webhooks.facts(card.id, webhooks.originOf(c));
    if (card.run_id) throw fail(400, '프로세스의 단계는 다른 보드로 옮길 수 없습니다.');
    if (boardId === card.board_id) throw fail(400, '이미 이 보드에 있는 카드입니다.');
    if (!seenBoardRow(boardId, c)) throw fail(404, '보드를 찾을 수 없습니다.');
    if (viewsOnly(boardId, c.get('user').id)) throw fail(403, isClosed(boardId) ? '종료된 보드로는 옮길 수 없습니다.' : '보기 전용인 보드로는 옮길 수 없습니다.');
    const stagesOf = (id: number) => columnsOf(id).map((k, _, all) => ({ ...k, stage: stageOf(all, k.id) }));
    const here = stagesOf(card.board_id);
    const there = stagesOf(boardId);
    if (!there.length) throw fail(400, '그 보드에는 컬럼이 없습니다.');
    /** The column that means the same there. */
    const columnFor = (id: number) => {
      const from = here.find((k) => k.id === id)!;
      const fits = there.filter((k) => k.stage === from.stage);
      return (fits.find((k) => k.name === from.name) ?? fits[0] ?? there[0]).id;
    };
    // A page leaves the pages under it where it was; on a board of documents it goes in at the end of the top.
    liftPagesUnder(x, card);
    run('UPDATE cards SET page_parent_id = NULL, page_position = ? WHERE id = ?', lastPage(x, boardId, null), card.id);
    const toDocs = isDocs(x, boardId);
    for (const r of [card, ...all('SELECT * FROM cards WHERE parent_id = ? ORDER BY position', card.id)]) {
      const given = get('UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS number', boardId)!.number;
      const columnId = columnFor(r.column_id);
      const isFirst = r.id === card.id;
      patch('cards', r.id, { board_id: boardId, number: given, column_id: columnId, ...(isFirst && { parent_id: null, position: lastPlace(null, columnId) }) });
      // On a board of tasks a card is written by one at a time again.
      if (!toDocs) dropSharedBody(x, r.id);
      // Who does not work on that board is not given it there.
      if (r.assignee_id !== null && (toDocs || !mayBeGiven(r.assignee_id, boardId))) updateCard(r.id, boardId, { assigneeId: null }, c.get('user').id);
      // Every board has labels of its own.
      for (const l of all('SELECT l.*, x.by_ai, x.position FROM labels l JOIN card_labels x ON x.label_id = l.id WHERE x.card_id = ?', r.id)) {
        const same = get('SELECT id FROM labels WHERE board_id = ? AND name = ?', boardId, l.name);
        const id = same?.id ?? insert('INSERT INTO labels (board_id, name, color) VALUES (?, ?, ?)', boardId, l.name, l.color);
        run('DELETE FROM card_labels WHERE card_id = ? AND label_id = ?', r.id, l.id);
        run('INSERT OR IGNORE INTO card_labels (card_id, label_id, by_ai, position) VALUES (?, ?, ?, ?)', r.id, id, l.by_ai, l.position);
      }
      touch(r.id);
    }
    // On a board of documents there are no subtasks: they are the pages under it there.
    if (toDocs) {
      all<{ id: number }>('SELECT id FROM cards WHERE parent_id = ? ORDER BY position, id', card.id)
        .forEach(({ id }, i) => run('UPDATE cards SET parent_id = NULL, page_parent_id = ?, page_position = ? WHERE id = ?', card.id, i, id));
    }
    // Gone from the one board, and there on the other.
    return () => {
      const there = rowOf('boards', boardId)!;
      if (before) webhooks.card(c, 'card.moved', card.id, { to: { board: { id: there.id, name: there.name } } }, before);
      webhooks.card(c, 'card.created', card.id, { from: before ? { board: before.board } : null });
    };
  }

  /**
   * Its owners close a board once its work is over. What is left undone stays with it, or goes on in another board,
   * the whole card with its subtasks. A board closed is opened again as it was.
   */
  app.post('/api/boards/:id/close', async (c) => {
    const b = ownBoardRow(c);
    if (b.personal_of || b.tutorial_of) throw fail(400, '내 작업과 시작하기 보드는 종료할 수 없습니다.');
    if (b.kind === 'docs') throw fail(400, '문서 보드는 종료하지 않습니다. 페이지는 그대로 두고 읽으면 됩니다.');
    if (b.closed_at) throw fail(409, '이미 종료된 보드입니다.');
    const { moveTo } = await body(c, z.object({ moveTo: z.number().int().nullable().optional() }));
    const left = all<CardRow>('SELECT c.* FROM cards c JOIN columns k ON k.id = c.column_id WHERE c.board_id = ? AND c.parent_id IS NULL AND k.is_done = 0 ORDER BY k.position, c.position', b.id);
    const told = tx(db, () => {
      let tells: (() => void)[] = [];
      if (moveTo != null) {
        if (moveTo === b.id || !seenBoardRow(moveTo, c) || isDocs(x, moveTo)) throw fail(404, '남은 카드를 옮길 보드를 찾을 수 없습니다.');
        if (viewsOnly(moveTo, c.get('user').id)) throw fail(403, isClosed(moveTo) ? '종료된 보드로는 옮길 수 없습니다.' : '보기 전용인 보드로는 옮길 수 없습니다.');
        if (left.some((card) => card.run_id)) throw fail(400, '프로세스의 단계는 다른 보드로 옮길 수 없습니다. 그대로 두고 종료해 주세요.');
        tells = left.map((card) => moveToBoard(c, card, moveTo));
      }
      run('UPDATE boards SET closed_at = ? WHERE id = ?', now(), b.id);
      return tells;
    });
    audit(c.get('user').id, 'board-close', null, `${b.name}${moveTo == null ? '' : ` → ${rowOf('boards', moveTo)!.name} (${left.length})`}`);
    told.forEach((tell) => tell());
    emit({ type: 'boards' });
    emit({ type: 'board', boardId: b.id });
    if (moveTo != null) emit({ type: 'board', boardId: moveTo });
    return c.json({ moved: told.length });
  });
  app.delete('/api/boards/:id/close', (c) => {
    const b = ownBoardRow(c);
    if (!b.closed_at) return c.json({ ok: true });
    run('UPDATE boards SET closed_at = NULL WHERE id = ?', b.id);
    audit(c.get('user').id, 'board-open', null, b.name);
    emit({ type: 'boards' });
    emit({ type: 'board', boardId: b.id });
    return c.json({ ok: true });
  });

  app.delete('/api/cards/:id', (c) => {
    const card = cardRow(c, 'remove');
    const before = webhooks.facts(card.id, webhooks.originOf(c));
    tx(db, () => {
      const process = card.run_id && rowOf('process_runs', card.run_id);
      if (process) changeProcess(process, { steps: [], remove: [card.id] }, c.get('user').id);
      // The page of a process run that is done goes with the run, as it did.
      else if (get('SELECT 1 FROM process_runs WHERE card_id = ?', card.id)) run('DELETE FROM cards WHERE id = ?', card.id);
      else {
        liftPagesUnder(x, card);
        // Into the trash of its board, where it can be put back for 30 days.
        toTrash(card, c.get('user').id);
      }
    });
    sweepFiles();
    emit({ type: 'board', boardId: card.board_id });
    if (before) webhooks.card(c, 'card.deleted', card.id, {}, before);
    return c.json({ ok: true });
  });

}
