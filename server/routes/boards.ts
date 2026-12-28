import { membersOf } from './members.ts';
import { z } from 'zod';
import { cardPath } from '../../shared/paths.ts';
import { plainText } from '../../shared/richText.ts';
import { BOARD_KINDS, type BoardDetail, type BoardItem, type GroupRole, type Guide, isAdmin, LABEL_COLORS, NO_BOARDS } from '../../shared/types.ts';
import { givenTo, seenBoard } from '../access.ts';
import { type App, fail, OWN_BOARD } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import { aiOn } from '../llm.ts';
import { makeTutorial } from '../tutorial.ts';
import type { BoardRow } from '../rows.ts';
import { richText, text } from '../schemas.ts';

/** Boards, their guides, columns and labels. */
export function boardRoutes(app: App, x: Ctx) {
  const { db, get, all, run, insert, emit, listeners, now, sweepFiles, patch, body, nameOf, toBoard, boardRow, isPrivate, openBoardRow, workBoardRow, viewsOnly, ownBoardRow, owns, labelRow, cardsWhere, givenBy, columnsOf, cardsOnOwn, addBoard } = x;
  const tutorial = makeTutorial(x);

  app.get('/api/boards', (c) => {
    const me = c.get('user').id;
    // Everyone has a board of their own. It is made when they first look.
    if (!get('SELECT 1 FROM boards WHERE personal_of = ?', me)) {
      tx(db, () => run('UPDATE boards SET personal_of = ? WHERE id = ?', me, addBoard(OWN_BOARD, me, true)));
    }
    // And who is new a 시작하기 board, the first time they look.
    tutorial.ensure(me);
    const groups = new Map<number, BoardItem['groups']>();
    for (const r of all<{ board_id: number; group_id: number; role: GroupRole }>('SELECT board_id, group_id, role FROM board_groups')) groups.set(r.board_id, [...(groups.get(r.board_id) ?? []), { groupId: r.group_id, role: r.role }]);
    const people = new Map<number, BoardItem['people']>();
    for (const r of all<{ board_id: number; user_id: number; role: 'owner' | 'member' }>('SELECT board_id, user_id, role FROM board_members WHERE user_id IS NOT NULL ORDER BY id')) {
      people.set(r.board_id, [...(people.get(r.board_id) ?? []), { userId: r.user_id, role: r.role }]);
    }
    return c.json<BoardItem[]>(
      all<BoardRow & { cards: number; open_cards: number; is_process: number; starred_at: string | null }>(
        `SELECT b.*,
           (SELECT COUNT(*) FROM cards c JOIN columns k ON k.id = c.column_id
            WHERE (c.board_id = b.id OR (c.assignee_id = b.personal_of AND c.board_id NOT IN (SELECT id FROM boards WHERE tutorial_of IS NOT NULL OR closed_at IS NOT NULL))) AND NOT k.is_done) AS open_cards,
           (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id) AS cards,
           EXISTS (SELECT 1 FROM process_runs r WHERE r.board_id = b.id AND r.card_id IS NULL) AS is_process,
           (SELECT s.created_at FROM board_stars s WHERE s.board_id = b.id AND s.user_id = ?) AS starred_at
         FROM boards b WHERE ${seenBoard('b')} ORDER BY b.name`,
        me, me,
      ).map((b) => ({ ...toBoard(b), cards: b.cards, openCards: b.open_cards, isProcess: !!b.is_process, isPersonal: !!b.personal_of, isTutorial: !!b.tutorial_of, people: b.personal_of ? [] : (people.get(b.id) ?? []), groups: b.personal_of ? [] : (groups.get(b.id) ?? []), starredAt: b.starred_at })),
    );
  });

  /**
   * Puts a board among the user's favorites, or takes it out: theirs alone, wherever they log in. One they no longer
   * see is not listed, as no board they do not see is.
   */
  app.put('/api/boards/:id/star', (c) => {
    const b = boardRow(c);
    const me = c.get('user').id;
    if (b.personal_of || b.tutorial_of) throw fail(400, '내 작업과 시작하기 보드는 늘 맨 위에 있습니다.');
    run('INSERT OR IGNORE INTO board_stars (user_id, board_id, created_at) VALUES (?, ?, ?)', me, b.id, now());
    tellBoards(me);
    return c.json({ ok: true });
  });
  app.delete('/api/boards/:id/star', (c) => {
    const me = c.get('user').id;
    run('DELETE FROM board_stars WHERE user_id = ? AND board_id = ?', me, boardRow(c).id);
    tellBoards(me);
    return c.json({ ok: true });
  });
  /** Their other windows show it too. */
  const tellBoards = (userId: number) => listeners.forEach((who, send) => who === userId && send({ type: 'boards' }));

  /** 서브관리자 and 슈퍼관리자 make boards, public unless they say. */
  app.post('/api/boards', async (c) => {
    if (!isAdmin(c.get('user'))) throw fail(403, NO_BOARDS);
    const { name, isPublic, kind } = await body(c, z.object({ name: text(60), isPublic: z.boolean().optional(), bodyEditor: z.literal('rich-text').optional(), kind: z.enum(BOARD_KINDS).optional() }));
    const id = tx(db, () => addBoard(name, c.get('user').id, false, isPublic ?? false, kind));
    emit({ type: 'boards' });
    return c.json({ id }, 201);
  });

  app.get('/api/boards/:id', (c) => {
    const b = boardRow(c);
    const me = c.get('user').id;
    // On the own board of someone else, only what they gave to the user.
    const cards = isPrivate(b, c)
      ? cardsWhere(`c.board_id = ? AND ${givenTo(me).sql}`, b.id, ...givenTo(me).args)
      : b.personal_of ? cardsOnOwn(b) : cardsWhere('c.board_id = ?', b.id);
    return c.json<BoardDetail>({
      board: { ...toBoard(b), name: nameOf(b, me) },
      columns: columnsOf(b.id),
      // On the own board of someone else, only the labels of what the user sees there.
      labels: (all('SELECT id, name, color FROM labels WHERE board_id = ? ORDER BY name', b.id) as BoardDetail['labels'])
        .filter((l) => !isPrivate(b, c) || cards.some((card) => card.labelIds.includes(l.id))),
      cards: x.llm.enabled !== false || !b.tutorial_of ? cards : cards.filter((card) => !get("SELECT 1 FROM missions WHERE card_id = ? AND key = 'ai'", card.id)),
      ...(b.personal_of === me && { given: givenBy(me) }),
      isOwner: owns(b, me),
      canWork: !viewsOnly(b.id, me),
      members: membersOf(x, b),
      ...(b.kind === 'docs' && {
        starred: all<{ card_id: number }>('SELECT s.card_id FROM card_stars s JOIN cards c ON c.id = s.card_id WHERE s.user_id = ? AND c.board_id = ? ORDER BY s.created_at, s.card_id', me, b.id).map((r) => r.card_id)
          .filter((id) => cards.some((card) => card.id === id)), // not one in the trash
      }),
    });
  });

  /**
   * The cards of a board as CSV, to open in Excel or take in elsewhere: with a BOM, so that Excel reads it as UTF-8,
   * and the names of the columns in Korean or English, as `lang` says, which the import here reads either way.
   */
  app.get('/api/boards/:id/export.csv', (c) => {
    const b = boardRow(c);
    if (isPrivate(b, c)) throw fail(403, '다른 사람의 개인 보드는 내보낼 수 없습니다.');
    const isKo = (c.req.query('lang') ?? 'ko') === 'ko';
    const cards = cardsWhere('c.board_id = ?', b.id);
    const columns = new Map(columnsOf(b.id).map((k) => [k.id, k.name]));
    const labels = new Map(all('SELECT id, name FROM labels WHERE board_id = ?', b.id).map((l) => [l.id as number, l.name as string]));
    const people = new Map(all('SELECT id, name, email FROM users').map((u) => [u.id as number, u]));
    const numbers = new Map(cards.map((k) => [k.id, k.number]));
    const bodies = new Map(all('SELECT id, body_text FROM cards WHERE board_id = ?', b.id).map((r) => [r.id as number, (r.body_text as string) ?? '']));
    const url = new URL(c.req.url);
    const origin = `${c.req.header('x-forwarded-proto') ?? url.protocol.slice(0, -1)}://${c.req.header('host') ?? url.host}`;
    const priorities = isKo ? { low: '낮음', medium: '보통', high: '높음', urgent: '긴급' } : { low: 'low', medium: 'medium', high: 'high', urgent: 'urgent' };
    const head = isKo
      ? ['번호', '제목', '상태', '우선순위', '담당자', '담당자 이메일', '시작일', '마감일', '완료일', '라벨', '상위 번호', '설명', '링크']
      : ['Number', 'Title', 'Status', 'Priority', 'Assignee', 'Assignee email', 'Start date', 'Due date', 'Completed', 'Labels', 'Parent number', 'Description', 'Link'];
    const rows = cards.toSorted((a, z) => a.number - z.number).map((k) => {
      const who = k.assigneeId === null ? null : people.get(k.assigneeId);
      return [
        String(k.number), k.title, columns.get(k.columnId) ?? '', priorities[k.priority as keyof typeof priorities] ?? k.priority, who?.name ?? '', who?.email ?? '',
        k.startDate ?? '', k.dueDate ?? '', k.doneDate ?? '', k.labelIds.map((id) => labels.get(id)).filter(Boolean).join(', '),
        k.parentId === null ? '' : String(numbers.get(k.parentId) ?? ''), bodies.get(k.id) ?? '', origin + cardPath(b.id, k.number),
      ];
    });
    // Excel runs a cell that begins as a formula does: such a cell is kept as text.
    const cell = (s: string) => {
      const safe = /^[=+@\t\r]|^-[^\s-]/.test(s) ? `'${s}` : s;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const csv = '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
    const file = `${b.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}.csv`;
    return c.body(csv, 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="board.csv"; filename*=UTF-8''${encodeURIComponent(file)}`,
    });
  });

  app.patch('/api/boards/:id', async (c) => {
    const b = ownBoardRow(c);
    const { name } = await body(c, z.object({ name: text(60) }));
    patch('boards', b.id, { name });
    run('UPDATE process_runs SET name = ? WHERE board_id = ? AND card_id IS NULL', name, b.id); // both name the same process
    emit({ type: 'boards' });
    emit({ type: 'board', boardId: b.id });
    return c.json({ ok: true });
  });

  app.delete('/api/boards/:id', (c) => {
    const b = openBoardRow(c);
    if (b.personal_of) throw fail(400, '기본 보드는 삭제할 수 없습니다.');
    if (!owns(b, c.get('user').id)) throw fail(403, '보드는 보드 오너만 삭제할 수 있습니다.');
    run('DELETE FROM boards WHERE id = ?', b.id);
    // Without its board the tutorial waits, till it is started again.
    if (b.tutorial_of) run("UPDATE users SET tutorial = 'later' WHERE id = ? AND tutorial = 'on'", b.tutorial_of);
    sweepFiles();
    emit({ type: 'boards' });
    emit({ type: 'board', boardId: b.id });
    return c.json({ ok: true });
  });

  // ---- Guides ----

  app.get('/api/boards/:id/guide', (c) => {
    const b = boardRow(c);
    const g = isPrivate(b, c) ? undefined : get('SELECT * FROM guides WHERE board_id = ?', b.id);
    return c.json<Guide>({
      text: g?.text ? JSON.parse(g.text) : null,
      plain: g?.plain ?? '',
      updatedBy: g?.updated_by ?? null,
      updatedAt: g?.updated_at ?? null,
      ai: aiOn(x.llm, 'guides') && g?.ai_at ? { text: g.ai_text, cards: g.ai_cards, at: g.ai_at } : null,
      isRunning: aiOn(x.llm, 'guides') && !!get("SELECT 1 FROM batch_runs WHERE board_id = ? AND status IN ('waiting', 'running')", b.id),
    });
  });

  app.patch('/api/boards/:id/guide', async (c) => {
    const b = ownBoardRow(c);
    const { text } = await body(c, z.object({ text: richText.nullable() }));
    run(
      `INSERT INTO guides (board_id, text, plain, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET text = excluded.text, plain = excluded.plain, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      b.id, text ? JSON.stringify(text) : '', plainText(text), c.get('user').id, now(),
    );
    emit({ type: 'guide' });
    return c.json({ ok: true });
  });

  // ---- Columns ----

  // Every board has the same three: 할 일, 진행 중 and 완료. Boards from before keep the columns they have.
  const fixed = () => {
    throw fail(403, '컬럼은 할 일, 진행 중, 완료로 정해져 있어 바꿀 수 없습니다.');
  };
  app.post('/api/boards/:id/columns', fixed);
  app.patch('/api/columns/:id', fixed);
  app.post('/api/columns/:id/move', fixed);
  app.delete('/api/columns/:id', fixed);

  // ---- Labels ----

  const labelBody = z.object({ name: text(30), color: z.enum(LABEL_COLORS) });

  app.post('/api/boards/:id/labels', async (c) => {
    const b = workBoardRow(c);
    const l = await body(c, labelBody);
    const id = insert('INSERT INTO labels (board_id, name, color) VALUES (?, ?, ?)', b.id, l.name, l.color);
    emit({ type: 'board', boardId: b.id });
    return c.json({ id }, 201);
  });

  app.patch('/api/labels/:id', async (c) => {
    const l = labelRow(c);
    const p = await body(c, labelBody.partial());
    patch('labels', l.id, { name: p.name, color: p.color });
    emit({ type: 'board', boardId: l.board_id });
    return c.json({ ok: true });
  });

  app.delete('/api/labels/:id', (c) => {
    const l = labelRow(c);
    // The AI must not bring it back on the cards that lose it.
    run('UPDATE cards SET labels_chosen = 1 WHERE id IN (SELECT card_id FROM card_labels WHERE label_id = ?)', l.id);
    run('DELETE FROM labels WHERE id = ?', l.id);
    emit({ type: 'board', boardId: l.board_id });
    return c.json({ ok: true });
  });

}
