import { z } from 'zod';
import { localDay } from '../shared/dates.ts';
import { findMentions } from '../shared/mentions.ts';
import { datesOf, inOrder, isTogether, MAX_STEPS, plan, type ProcessChange, reschedule, shiftDate, shiftsAfter, type Step, tidy, withLags, withoutStep, workday } from '../shared/process.ts';
import { countChecks, plainText, toRichText } from '../shared/richText.ts';
import { type BoardKind, NO_PROCESSES, type Notice, type Process, stageOf } from '../shared/types.ts';
import type { AccessTools } from './access.ts';
import { type Core, fail } from './core.ts';
import type { Reads } from './reads.ts';
import { tx } from './db.ts';
import type { CardRow, ProcessRow, RunRow } from './rows.ts';
import { cardPatch } from './schemas.ts';
import { isLargeLoss } from './text.ts';
import { dropSharedBody, mentionAuthors, sessionOf, writersSince } from './collab.ts';

/** For how long one person's changes to a body count as one version, and how many versions a card keeps. */
const VERSION_MS = 10 * 60 * 1000;
const MAX_VERSIONS = 50;

/** What changes cards, and tells people about it. */
export function makeWork(x: Core & AccessTools & Reads) {
  const { get, all, rowOf, run, insert, emitNotices, now, patch, sees, unfinishedBefore, columnsOf, stepsOf } = x;

  /** Whether a card on a board may be given to someone: they are still on the team, and work on the board. Cards on someone's own board may be given to anyone. */
  const mayBeGiven = (userId: number, boardId: number) =>
    !!get('SELECT 1 FROM users WHERE id = ? AND active = 1', userId) && (!!rowOf('boards', boardId)!.personal_of || (x.seesBoard(boardId, userId) && !x.viewsOnly(boardId, userId)));

  /**
   * A board with the usual columns. Who made it runs it; a public one the whole team works on, a private one only
   * whom its owners put in. Someone's own board has no members: it is theirs.
   */
  function addBoard(name: string, userId: number, isOwn = false, isPublic = false, kind: BoardKind = 'tasks'): number {
    const id = insert('INSERT INTO boards (name, created_by, created_at, is_public, kind) VALUES (?, ?, ?, ?, ?)', name, userId, now(), Number(!isOwn && isPublic), kind);
    if (!isOwn) run("INSERT INTO board_members (board_id, user_id, role) VALUES (?, ?, 'owner')", id, userId);
    // Pages are not done: one column holds them all, which nobody sees.
    if (kind === 'docs') {
      run("INSERT INTO columns (board_id, name, is_done, position, color) VALUES (?, '문서', 0, 0, 'gray')", id);
      return id;
    }
    ['할 일', '진행 중', '완료'].forEach((col, i) =>
      run(
        'INSERT INTO columns (board_id, name, is_done, position, color) VALUES (?, ?, ?, ?, ?)',
        id, col, Number(i === 2), i, ['gray', 'blue', 'green'][i],
      ),
    );
    return id;
  }
  /**
   * Carries out a process: a board with a card for every step, or, when it goes into a board there is, a card there with
   * a subtask for every step. Who is to do each step is as `assignees` says or else as the template does. `boardId`
   * says where it goes instead of the template; null makes a board, private unless `isPublic` says not. Once only, unless
   * it is repeated.
   */
  function startProcess(
    process: ProcessRow,
    p: { name: string; startDate: string; assignees?: Record<string, number | null>; boardId?: number | null; isPublic?: boolean },
    by: number,
  ): { id: number; boardId: number; cardNumber?: number } {
    if (!get("SELECT 1 FROM users WHERE id=? AND active=1 AND role IN ('admin', 'super')", by)) throw fail(403, NO_PROCESSES);
    const list = (JSON.parse(process.steps) as Process['steps']).map((s) => (p.assignees && String(s.id) in p.assignees ? { ...s, assigneeId: p.assignees[s.id] } : s));
    if (!list.length) throw fail(400, '단계가 없습니다. 먼저 단계를 만들어 주세요.');
    return tx(x.db, () => {
      const isMade = get('SELECT 1 FROM process_runs r WHERE r.process_id = ? AND (r.card_id IS NOT NULL OR EXISTS (SELECT 1 FROM cards c WHERE c.run_id = r.id))', process.id);
      if (!process.is_repeated && isMade) {
        throw fail(409, '이 틀로 이미 프로세스를 만들었습니다. 또 만들려면 반복 업무로 바꿔 주세요.');
      }
      const into = p.boardId === undefined ? process.board_id : p.boardId;
      if (into !== null) return addRun(process, list, p, into, by);
      const boardId = addBoard(p.name, by, false, p.isPublic ?? false);
      // Those who do its steps work on it.
      for (const s of list) {
        if (s.assigneeId !== null && get('SELECT 1 FROM users WHERE id = ? AND active = 1', s.assigneeId)) run('INSERT OR IGNORE INTO board_members (board_id, user_id) VALUES (?, ?)', boardId, s.assigneeId);
      }
      const runId = insert(
        'INSERT INTO process_runs (board_id, process_id, name, steps, start_date, started_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        boardId, process.id, p.name, list.length, p.startDate, by, now(),
      );
      changeProcess({ id: runId, board_id: boardId, start_date: p.startDate }, { steps: list.map((s) => ({ ...s, id: -s.id, after: s.after.map((id) => -id), together: s.together?.map((id) => -id) })), remove: [] }, by);
      return { id: runId, boardId };
    });
  }
  /** Carries out a process inside a board there is: a card for the whole, and a subtask for each step, dated as planned. */
  function addRun(process: ProcessRow, list: Step[], p: { name: string; startDate: string }, boardId: number, by: number) {
    if (!x.seesBoard(boardId, by)) throw fail(404, '넣을 보드를 찾을 수 없습니다.');
    if (x.viewsOnly(boardId, by)) throw fail(403, '보기 전용인 보드에는 프로세스를 넣을 수 없습니다.');
    const column = get('SELECT id FROM columns WHERE board_id = ? ORDER BY is_done, position LIMIT 1', boardId);
    if (!column) throw fail(400, '넣을 보드에 컬럼이 없습니다.');
    const start = workday(p.startDate, 0);
    const { slots, days } = plan(list);
    const add = (title: string, parentId: number | null) => {
      const { number } = get('UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS number', boardId)!;
      const id = insert(
        'INSERT INTO cards (board_id, column_id, number, title, start_date, position, created_by, created_at, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        boardId, column.id, number, title, start, lastPlace(parentId, column.id), by, now(), parentId,
      );
      return { id, number: number as number };
    };
    const whole = add(p.name, null);
    updateCard(whole.id, boardId, { assigneeId: by, startDate: start, dueDate: workday(start, Math.max(1, days) - 1) }, by);
    for (const s of list) {
      const { start: first, end } = slots.get(s.id)!;
      // People may have left the team since, or not work on the board.
      const assignee = s.assigneeId !== null && mayBeGiven(s.assigneeId, boardId) ? s.assigneeId : null;
      const { id } = add(s.title, whole.id);
      updateCard(id, boardId, { assigneeId: assignee, startDate: workday(start, first), dueDate: workday(start, end - 1), description: toRichText(s.note, []) ?? undefined }, by);
    }
    const id = insert(
      'INSERT INTO process_runs (board_id, process_id, name, steps, start_date, started_by, created_at, card_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      boardId, process.id, p.name, list.length, start, by, now(), whole.id,
    );
    return { id, boardId, cardNumber: whole.number };
  }

  /** Works out which steps may be late, and by how much. */
  function noteSlack(runId: number) {
    const { start_date } = get('SELECT start_date FROM process_runs WHERE id = ?', runId)!;
    const { slots } = plan(withLags(inOrder(stepsOf(runId))!, start_date));
    for (const [id, { isCritical, slack }] of slots) patch('cards', id, { is_critical: Number(isCritical), slack });
  }

  /** Changes the steps of a process that is being carried out, and with them its cards. Gives the ids of new cards. */
  function changeProcess(process: Pick<RunRow, 'id' | 'board_id' | 'start_date'>, change: ProcessChange, actorId: number): number[] {
    const old = inOrder(stepsOf(process.id))!;
    const isKnown = (id: number) => old.some((s) => s.id === id);
    const removed = new Set(change.remove.filter(isKnown));
    let kept = old;
    for (const id of removed) kept = withoutStep(kept, id);

    // Someone else may have deleted a card in the meantime, or added one.
    const named = change.steps.filter((s) => s.id < 0 || kept.some((k) => k.id === s.id));
    const ids = new Set([...kept.map((s) => s.id), ...named.map((s) => s.id)]);
    if (new Set(named.map((s) => s.id)).size !== named.length) throw fail(400, '같은 단계가 두 번 있습니다.');
    const steps = inOrder(
      [
        ...named.map((s): Step => ({ title: '새 단계', note: '', assigneeId: null, days: 1, after: [], ...kept.find((k) => k.id === s.id), ...s })),
        ...kept.filter((k) => !named.some((s) => s.id === k.id)),
      ].map((s) => tidy({ ...s, after: [...new Set(s.after)].filter((id) => ids.has(id)) })),
    );
    if (!steps) throw fail(400, '단계들이 서로를 기다리고 있습니다. 선행 단계를 확인해 주세요.');
    if (steps.length > MAX_STEPS) throw fail(400, '단계는 {0}개까지 만들 수 있습니다.', { 0: MAX_STEPS });
    const stageNow = (id: number) => {
      const card = get('SELECT board_id, column_id FROM cards WHERE id = ?', id)!;
      return stageOf(columnsOf(card.board_id), card.column_id);
    };
    const dates = reschedule(
      old,
      steps.map((s) => {
        const before = old.find((o) => o.id === s.id);
        return { ...s, dates: before && datesOf(before, named.find((n) => n.id === s.id) ?? {}), isDone: !!before && stageNow(s.id) === 'done' };
      }),
      process.start_date,
    );

    const wasWaiting = new Set(old.filter((s) => unfinishedBefore(s.id).length).map((s) => s.id));
    for (const id of removed) run('DELETE FROM cards WHERE id = ?', id);
    const column = get('SELECT id FROM columns WHERE board_id = ? ORDER BY is_done, position LIMIT 1', process.board_id)!;
    const cardIds = new Map<number, number>();
    const added: number[] = [];
    for (const [i, s] of steps.entries()) {
      const moved = dates.get(s.id);
      const from = moved && `${moved.from}T00:00:00`;
      if (s.id > 0) {
        const { title, assigneeId, start } = named.find((n) => n.id === s.id) ?? {};
        if (title !== undefined || assigneeId !== undefined) updateCard(s.id, process.board_id, { title, assigneeId }, actorId);
        if (moved) patch('cards', s.id, { due_date: moved.to, due_from: from });
        // Moving a card says when the work on it has begun, which can be corrected.
        if (start && stageNow(s.id) !== 'todo') patch('cards', s.id, { start_date: start });
      } else {
        const { number } = get('UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS number', process.board_id)!;
        // People may have left the team since, or not work on the board.
        const assignee = s.assigneeId !== null && mayBeGiven(s.assigneeId, process.board_id) ? s.assigneeId : null;
        const doc = toRichText(s.note, []);
        const id = insert(
          `INSERT INTO cards (board_id, column_id, number, title, description, body_text, due_date, due_from, assignee_id, position,
             created_by, created_at, updated_at, run_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          process.board_id, column.id, number, s.title, doc ? JSON.stringify(doc) : '', plainText(doc), moved!.to, from!, assignee,
          lastPlace(null, column.id), actorId, now(), now(), process.id,
        );
        if (doc) run('INSERT INTO card_versions (card_id, user_id, description, started_at, saved_at) VALUES (?, ?, ?, ?, ?)', id, actorId, JSON.stringify(doc), now(), now());
        if (assignee !== null) noteAssignee(id, assignee, actorId);
        // The others hear of it when it is their turn.
        if (assignee !== null && !s.after.length) notify(assignee, actorId, id, 'assigned');
        added.push(id);
        cardIds.set(s.id, id);
      }
      const id = cardIds.get(s.id) ?? s.id;
      patch('cards', id, { step: i + 1 });
      run('DELETE FROM card_links WHERE card_id = ?', id);
      for (const before of s.after) run('INSERT INTO card_links VALUES (?, ?, ?)', id, cardIds.get(before) ?? before, Number(isTogether(s, before)));
    }
    patch('process_runs', process.id, { steps: steps.length });
    noteSlack(process.id);
    keepPlan(process.id);

    const order = steps.filter((s) => s.id > 0).map((s) => s.id);
    if (added.length || order.join() !== old.filter((s) => !removed.has(s.id)).map((s) => s.id).join()) sortSteps(process);
    for (const s of steps) {
      if (s.id < 0) continue;
      const waits = unfinishedBefore(s.id).length > 0;
      if (waits !== wasWaiting.has(s.id)) tellNext([s.id], actorId, !waits);
    }
    return added;
  }

  /** Puts the cards of a process into the order of its steps in each column. Other cards keep their places. */
  function sortSteps(process: Pick<RunRow, 'id' | 'board_id'>) {
    for (const { id } of all('SELECT id FROM columns WHERE board_id = ?', process.board_id)) {
      const cards = all('SELECT id, run_id, step FROM cards WHERE column_id = ? AND parent_id IS NULL ORDER BY position', id);
      const inSteps = cards.filter((c) => c.run_id === process.id).sort((a, b) => a.step - b.step);
      cards.forEach((c, i) => run('UPDATE cards SET position = ? WHERE id = ?', i, c.run_id === process.id ? inSteps.shift()!.id : c.id));
    }
  }
  /** The position after the last card in a column, or after the last subtask of a card. */
  const lastPlace = (parentId: number | null, columnId: number) =>
    (parentId === null
      ? get('SELECT COALESCE(MAX(position), -1) + 1 AS place FROM cards WHERE parent_id IS NULL AND column_id = ?', columnId)
      : get('SELECT COALESCE(MAX(position), -1) + 1 AS place FROM cards WHERE parent_id = ?', parentId))!.place as number;

  /** Makes a card a subtask of another one, or a card of its own again. */
  function setParent(card: CardRow, parentId: number | null) {
    if (card.parent_id === parentId) return;
    if (parentId !== null) {
      const parent = get<CardRow>('SELECT * FROM cards WHERE id = ? AND board_id = ?', parentId, card.board_id);
      if (!parent || parent.id === card.id) throw fail(400, '상위 카드를 찾을 수 없습니다.');
      if (parent.parent_id !== null) throw fail(400, '하위 작업 아래에는 하위 작업을 둘 수 없습니다.');
      if (get('SELECT 1 FROM cards WHERE parent_id = ? LIMIT 1', card.id)) {
        throw fail(400, '하위 작업이 있는 카드는 다른 카드의 하위로 옮길 수 없습니다.');
      }
    }
    patch('cards', card.id, { parent_id: parentId, position: lastPlace(parentId, card.column_id) });
  }

  /**
   * Notes the day when the work on a card begins or ends, after the card has got to another column from `from`.
   * A card that is not a step of a process starts on the day it is made, until the work begins or someone chooses a day.
   */
  function noteWork(cardId: number, from: number) {
    const card = get('SELECT board_id, column_id, run_id, start_date, start_chosen, done_date FROM cards WHERE id = ?', cardId)!;
    const columns = columnsOf(card.board_id);
    const [stage, was] = [stageOf(columns, card.column_id), stageOf(columns, from)];
    const today = localDay();
    const isGuess = !card.run_id && !card.start_chosen;
    let start: string | null;
    if (stage === 'todo') start = card.run_id ? null : isGuess ? today : card.start_date;
    else if (was === 'todo' && isGuess) start = today;
    else start = card.start_date && card.start_date < today ? card.start_date : today; // it may begin before the day that was planned
    patch('cards', cardId, { start_date: start, done_date: stage === 'done' ? card.done_date ?? today : null });
    // The work on it is over, and with it what anyone was told to do there: their notices of it are done.
    if (stage === 'done' && was !== 'done') {
      const told = all('SELECT DISTINCT user_id FROM notices WHERE card_id = ? AND is_done = 0', cardId);
      run('UPDATE notices SET is_read = 1, is_done = 1 WHERE card_id = ? AND is_done = 0', cardId);
      for (const r of told) emitNotices(r.user_id);
    }
  }

  /** Keeps the dates of the steps as what was planned, until the work on the first of them begins. After that only for new steps. */
  function keepPlan(runId: number) {
    const cards = all('SELECT board_id, column_id FROM cards WHERE run_id = ?', runId);
    const isUnderWay = cards.some((c) => stageOf(columnsOf(c.board_id), c.column_id) !== 'todo');
    run(`UPDATE cards SET plan_from = substr(due_from, 1, 10), plan_to = due_date WHERE run_id = ? ${isUnderWay ? 'AND plan_to IS NULL' : ''}`, runId);
  }

  const touch = (cardId: number) => run('UPDATE cards SET updated_at = ? WHERE id = ?', now(), cardId);

  /** Takes back what the user is not yet done with. */
  const dropUnread = (userId: number, cardId: number, kind: Notice['kind']) =>
    run('DELETE FROM notices WHERE user_id = ? AND card_id = ? AND kind = ? AND is_done = 0', userId, cardId, kind);

  function notify(userId: number, actorId: number, cardId: number, kind: Notice['kind'], commentId: number | null = null) {
    if (userId === actorId) return;
    // A notice tells what was said, which is not for someone who may not see the card.
    if (!sees(get('SELECT * FROM cards WHERE id = ?', cardId)!, userId)) return;
    // Of a body or an assignee only the latest state matters; each comment is news of its own.
    if (kind !== 'comment' && kind !== 'reply') dropUnread(userId, cardId, kind);
    run(
      'INSERT INTO notices (user_id, actor_id, card_id, kind, comment_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      userId, actorId, cardId, kind, commentId, now(),
    );
    emitNotices(userId);
  }

  const people = () => all('SELECT id, name FROM users WHERE active = 1') as { id: number; name: string }[];

  /** How often each person is mentioned in a text. */
  function mentioned(text: string): Map<number, number> {
    const counts = new Map<number, number>();
    if (!text.includes('@')) return counts;
    for (const m of findMentions(text, people())) for (const { id } of m.people) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  }

  /**
   * A body is saved while it is being written, so only mentions that were not there before count. On a page written by
   * many at once, a mention is told as by the one who wrote it, not by whoever saved the page.
   */
  function notifyBody(cardId: number, actorId: number, before: string, after: string, isShared = false) {
    const [old, next] = [mentioned(before), mentioned(after)];
    const added = [...next].filter(([userId, count]) => count > (old.get(userId) ?? 0)).map(([userId]) => userId);
    const authors = isShared && added.length ? mentionAuthors(x, cardId, people()) : new Map<number, number[]>();
    for (const userId of added) notify(userId, authors.get(userId)?.[0] ?? actorId, cardId, 'body');
    for (const userId of old.keys()) {
      if (next.has(userId)) continue;
      dropUnread(userId, cardId, 'body');
      emitNotices(userId);
    }
  }

  /**
   * Keeps the new body of a card as a version; `card` is how it was before. Bodies are saved every time
   * typing pauses, so what one person writes in one go stays one version.
   */
  function keepVersion(card: CardRow, description: string, words: string, userId: number, isRestored: boolean, isShared = false) {
    if (description === card.description) return;
    const add = (user: number | null, text: string, at: string, writers: number[] = []) =>
      run('INSERT INTO card_versions (card_id, user_id, description, started_at, saved_at, writers) VALUES (?, ?, ?, ?, ?, ?)', card.id, user, text, at, at, JSON.stringify(writers));
    const [last, previous] = all('SELECT * FROM card_versions WHERE card_id = ? ORDER BY id DESC LIMIT 2', card.id);
    if (!last && card.description) add(null, card.description, card.updated_at || card.created_at);
    // On a page written by many at once, whoever saves it saves what the others wrote too: what was written together
    // since a version began goes on in it, with all who wrote it.
    const together = isShared && last ? writersSince(x, card.id, last.started_at) : [];
    const goesOn =
      !isRestored && last !== undefined &&
      (last.user_id === userId || (isShared && ((JSON.parse(last.writers) as number[]).includes(userId) || (last.user_id !== null && together.includes(last.user_id))))) &&
      Date.now() - Date.parse(last.started_at) < VERSION_MS && !isLargeLoss(card.body_text, words);
    const others = (ids: number[], but: number | null) => [...new Set(ids)].filter((id) => id !== but);
    if (!goesOn) add(userId, description, now(), isShared ? others(writersSince(x, card.id, last?.saved_at ?? ''), userId) : []);
    else if (previous?.description === description) run('DELETE FROM card_versions WHERE id = ?', last.id); // the change was undone
    else {
      const writers = isShared ? others([...JSON.parse(last.writers), ...together, userId], last.user_id) : undefined;
      patch('card_versions', last.id, { description, saved_at: now(), writers: writers && JSON.stringify(writers) });
    }
    run(
      'DELETE FROM card_versions WHERE card_id = ? AND id NOT IN (SELECT id FROM card_versions WHERE card_id = ? ORDER BY id DESC LIMIT ?)',
      card.id, card.id, MAX_VERSIONS,
    );
  }

  /** Keeps who a card is given to; null when it is taken away again. */
  const noteAssignee = (cardId: number, userId: number | null, actorId: number) =>
    run('INSERT INTO card_assignees (card_id, user_id, actor_id, created_at) VALUES (?, ?, ?, ?)', cardId, userId, actorId, now());

  function updateCard(id: number, boardId: number, p: z.infer<typeof cardPatch>, actorId: number, isRestored = false): { shifted: number } {
    let shifted = 0;
    const before = rowOf('cards', id)!;
    if (p.assigneeId != null && !mayBeGiven(p.assigneeId, boardId)) {
      throw fail(400, !get('SELECT 1 FROM users WHERE id = ? AND active = 1', p.assigneeId) ? '담당자로 지정할 수 없는 팀원입니다.' : x.viewsOnly(boardId, p.assigneeId) ? '보기 전용 멤버는 담당자로 지정할 수 없습니다.' : '이 보드의 멤버가 아니라 담당자로 지정할 수 없습니다.');
    }
    if (p.parentId !== undefined) setParent(before, p.parentId);
    patch('cards', id, {
      title: p.title,
      priority: p.priority,
      due_date: p.dueDate,
      // A step of a process does not begin after its end.
      due_from: p.dueDate && (before.run_id && (before.due_from ?? '').slice(0, 10) > p.dueDate ? `${p.dueDate}T00:00:00` : before.due_from ?? now()),
      assignee_id: p.assigneeId,
      start_date: p.startDate,
      start_chosen: p.startDate === undefined ? undefined : 1,
    });
    touch(id);
    if (p.assigneeId !== undefined && p.assigneeId !== before.assignee_id) {
      noteAssignee(id, p.assigneeId, actorId);
      if (before.assignee_id !== null) {
        dropUnread(before.assignee_id, id, 'assigned');
        emitNotices(before.assignee_id);
      }
      if (p.assigneeId !== null) notify(p.assigneeId, actorId, id, 'assigned');
    }
    if (p.dueDate !== undefined && before.run_id) {
      shifted = p.dueDate === before.due_date ? 0 : shiftSteps(before.run_id, id, before.due_date);
      noteSlack(before.run_id);
      keepPlan(before.run_id);
    }
    // A body saved from a page written by many at once, whose shared state was let go of or put in again since.
    if (p.description !== undefined && p.collab && sessionOf(x, id) !== p.collab) throw fail(409, '페이지를 다시 불러와야 합니다. 그사이 다른 방법으로 본문이 바뀌었습니다.');
    if (p.description !== undefined) {
      const { done, total } = countChecks(p.description);
      const words = plainText(p.description);
      const description = p.description ? JSON.stringify(p.description) : '';
      keepVersion(before, description, words, actorId, isRestored, !!p.collab);
      patch('cards', id, {
        description,
        check_done: done,
        check_total: total,
        body_text: words,
      });
      notifyBody(id, actorId, before.body_text, words, !!p.collab);
      // Written another way than by the shared writing of the page, which then starts again from this body.
      if (!p.collab) dropSharedBody(x, id);
    }
    if (p.labelIds) {
      const had = all('SELECT label_id FROM card_labels WHERE card_id = ?', id).map((l) => l.label_id as number);
      const removed = had.filter((l) => !p.labelIds!.includes(l));
      const added = p.labelIds.filter((l) => !had.includes(l));
      for (const labelId of removed) run('DELETE FROM card_labels WHERE card_id = ? AND label_id = ?', id, labelId);
      for (const labelId of new Set(added)) {
        // Skips labels of other boards and ones that were just deleted.
        run('INSERT INTO card_labels (card_id, label_id) SELECT ?, id FROM labels WHERE id = ? AND board_id = ?', id, labelId, boardId);
      }
      // In the order given: the first is the one that the card shows first.
      [...new Set(p.labelIds)].forEach((labelId, i) => run('UPDATE card_labels SET position = ? WHERE card_id = ? AND label_id = ?', i, id, labelId));
      // From then on the AI leaves it alone, also when no label is left.
      if (removed.length || added.length) patch('cards', id, { labels_chosen: 1 });
    }
    return { shifted };
  }

  /** Moves the dates of the steps that come after one whose due date has changed. Gives how many have moved. */
  function shiftSteps(runId: number, cardId: number, oldDue: string | null): number {
    const dates = new Map(
      all('SELECT c.id, c.due_date, c.due_from, k.is_done FROM cards c JOIN columns k ON k.id = c.column_id WHERE c.run_id = ?', runId).map((r) => [r.id as number, r]),
    );
    const steps = inOrder(stepsOf(runId))!.map((s) => ({ ...s, dueDate: dates.get(s.id)!.due_date as string | null, isDone: !!dates.get(s.id)!.is_done }));
    const shifts = shiftsAfter(steps, cardId, oldDue);
    for (const [id, days] of shifts) {
      const { due_date, due_from } = dates.get(id)!;
      patch('cards', id, { due_date: shiftDate(due_date, days), due_from: due_from && `${shiftDate(due_from.slice(0, 10), days)}T00:00:00` });
    }
    return shifts.size;
  }

  /** The steps that wait for a card to end: those right after it, and those that begin together with them. */
  const stepsAfter = (cardId: number) =>
    all(
      `WITH RECURSIVE next(id) AS (
         SELECT card_id FROM card_links WHERE after_id = ? AND together = 0
         UNION SELECT l.card_id FROM card_links l JOIN next ON l.after_id = next.id WHERE l.together = 1
       ) SELECT id FROM next`,
      cardId,
    ).map((r) => r.id as number);

  /** Tells those whose turn it is in a process. When something was not done after all, it takes that back. */
  function tellNext(cardIds: number[], actorId: number, isDone: boolean) {
    for (const id of cardIds) {
      const card = get('SELECT c.assignee_id, k.is_done FROM cards c JOIN columns k ON k.id = c.column_id WHERE c.id = ?', id)!;
      if (card.assignee_id === null || card.is_done) continue;
      if (isDone && !unfinishedBefore(id).length) notify(card.assignee_id, actorId, id, 'ready');
      if (!isDone) {
        dropUnread(card.assignee_id, id, 'ready');
        emitNotices(card.assignee_id);
      }
    }
  }

  return { addBoard, mayBeGiven, startProcess, noteSlack, changeProcess, sortSteps, lastPlace, setParent, noteWork, keepPlan, touch, dropUnread, notify, mentioned, notifyBody, keepVersion, noteAssignee, updateCard, shiftSteps, stepsAfter, tellNext };
}
export type Work = ReturnType<typeof makeWork>;
