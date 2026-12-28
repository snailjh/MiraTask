import type { Context } from 'hono';
import { z } from 'zod';
import { localDay } from '../../shared/dates.ts';
import { inOrder, tidy } from '../../shared/process.ts';
import { dayAfter, type Every, isRepeat, nextRun, REPEATS } from '../../shared/repeat.ts';
import type { Process } from '../../shared/types.ts';
import { type App, type Env, fail } from '../core.ts';
import { seenBoard } from '../access.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import type { ProcessRow, RunRow } from '../rows.ts';
import { processChange, steps, text } from '../schemas.ts';
import { isAdmin, NO_PROCESSES } from '../../shared/types.ts';

/** Process templates, and the boards made from them. */
export function processRoutes(app: App, x: Ctx) {
  const { db, get, all, run, insert, emit, now, sweepFiles, patch, body, processRow, ownProcessRow, ownRunBoardRow, startProcess, changeProcess, seenBoardRow, isPrivate, viewsOnly } = x;
  /** A board the user may put a process into, or null for a board of its own. */
  const intoBoard = (id: number | null, c: Context<Env>) => {
    if (id === null) return null;
    const b = seenBoardRow(id, c);
    if (!b || isPrivate(b, c)) throw fail(404, '넣을 보드를 찾을 수 없습니다.');
    // Who only looks at a board makes nothing on it, by a process neither.
    if (viewsOnly(b.id, c.get('user').id)) throw fail(403, '보기 전용으로 있는 보드에는 프로세스를 넣을 수 없습니다.');
    return b.id;
  };
  const repeat = z.object({ every: z.enum(REPEATS), on: z.number().int() }).refine(isRepeat, '반복할 날을 다시 골라 주세요.');

  // The templates are the team's, to start from; who runs them where is told only of boards the user sees. A guest
  // brought into one board from outside sees none of it.
  app.get('/api/processes', (c) => {
    const me = c.get('user');
    if (me.isGuest) return c.json<Process[]>([]);
    const runs = [
      ...all(
        `SELECT r.*, NULL AS card_number, COUNT(c.id) AS cards, COALESCE(SUM(k.is_done), 0) AS done
         FROM process_runs r JOIN boards b ON b.id = r.board_id LEFT JOIN cards c ON c.run_id = r.id LEFT JOIN columns k ON k.id = c.column_id
         WHERE r.card_id IS NULL AND ${seenBoard('b')} GROUP BY r.id HAVING COUNT(c.id) > 0`,
        me.id,
      ),
      // In a board there is: the subtasks of its card.
      ...all(
        `SELECT r.*, p.number AS card_number, COUNT(s.id) AS cards, COALESCE(SUM(k.is_done), 0) AS done
         FROM process_runs r JOIN cards p ON p.id = r.card_id JOIN boards b ON b.id = p.board_id LEFT JOIN cards s ON s.parent_id = p.id LEFT JOIN columns k ON k.id = s.column_id
         WHERE ${seenBoard('b')} GROUP BY r.id`,
        me.id,
      ),
    ].toSorted((a, b) => b.id - a.id);
    return c.json<Process[]>(
      all<ProcessRow>('SELECT * FROM processes ORDER BY name, id').map((p) => ({
        id: p.id,
        name: p.name,
        createdBy: p.created_by,
        isRepeated: !!p.is_repeated,
        repeat: p.repeat ? { every: p.repeat as Every, on: p.repeat_on! } : null,
        nextRun: p.next_run,
        boardId: p.board_id,
        steps: JSON.parse(p.steps),
        runs: runs.filter((r) => r.process_id === p.id).map((r) => ({
          id: r.id, boardId: r.board_id, cardNumber: r.card_number, name: r.name, startDate: r.start_date, startedBy: r.started_by, cards: r.cards, done: r.done,
        })),
      })),
    );
  });

  app.post('/api/processes', async (c) => {
    if (!isAdmin(c.get('user'))) throw fail(403, NO_PROCESSES);
    const { name } = await body(c, z.object({ name: text(60) }));
    const id = insert('INSERT INTO processes (name, created_by, created_at) VALUES (?, ?, ?)', name, c.get('user').id, now());
    emit({ type: 'processes' });
    return c.json({ id }, 201);
  });

  app.patch('/api/processes/:id', async (c) => {
    const process = ownProcessRow(c);
    const p = await body(c, z.object({ name: text(60).optional(), isRepeated: z.boolean().optional(), repeat: repeat.nullable().optional(), boardId: z.number().int().nullable().optional(), steps: steps.optional() }));
    const ids = new Set(p.steps?.map((s) => s.id));
    if (p.steps && (ids.size !== p.steps.length || p.steps.some((s) => s.after.some((id) => !ids.has(id))))) {
      throw fail(400, '선행 단계를 찾을 수 없습니다.');
    }
    const sorted = p.steps && inOrder(p.steps.map(tidy));
    if (sorted === null) throw fail(400, '단계들이 서로를 기다리고 있습니다. 선행 단계를 확인해 주세요.');
    // Running every month is running more than once; and what is not repeated does not run by itself.
    const isRepeated = p.repeat ? true : p.isRepeated;
    const every = isRepeated === false ? null : p.repeat;
    patch('processes', process.id, {
      name: p.name,
      is_repeated: isRepeated === undefined ? undefined : Number(isRepeated),
      steps: sorted && JSON.stringify(sorted),
      board_id: p.boardId === undefined ? undefined : intoBoard(p.boardId, c),
    });
    if (every !== undefined) {
      // From tomorrow: what is set today does not make something by itself at once, next to what is made by hand.
      run('UPDATE processes SET repeat = ?, repeat_on = ?, next_run = ? WHERE id = ?', every?.every ?? null, every?.on ?? null, every && nextRun(every, dayAfter(localDay())), process.id);
    }
    emit({ type: 'processes' });
    return c.json({ ok: true });
  });

  /** The boards that were made from it stay. */
  app.delete('/api/processes/:id', (c) => {
    const process = ownProcessRow(c);
    run('DELETE FROM processes WHERE id = ?', process.id);
    emit({ type: 'processes' });
    return c.json({ ok: true });
  });

  /** Makes a board with a card for every step. */
  app.post('/api/processes/:id/run', async (c) => {
    if (!isAdmin(c.get('user'))) throw fail(403, NO_PROCESSES);
    const process = processRow(c);
    // Who is to do each step, when the one who starts it chooses others than the template says.
    const p = await body(c, z.object({ name: text(60), startDate: z.iso.date(), assignees: z.record(z.string(), z.number().int().nullable()).optional(), boardId: z.number().int().nullable().optional(), isPublic: z.boolean().optional() }));
    const made = startProcess(process, { ...p, boardId: p.boardId === undefined ? undefined : intoBoard(p.boardId, c) }, c.get('user').id);
    // Made by hand on a day it is to be made by itself, or later: that time is done.
    const today = localDay();
    if (process.repeat && process.next_run && process.next_run <= today) {
      run('UPDATE processes SET next_run = ? WHERE id = ?', nextRun({ every: process.repeat as Every, on: process.repeat_on! }, dayAfter(today)), process.id);
      emit({ type: 'processes' });
    }
    emit({ type: 'boards' });
    emit({ type: 'board', boardId: made.boardId });
    return c.json(made, 201);
  });

  app.post('/api/boards/:id/process', async (c) => {
    const b = ownRunBoardRow(c);
    const change = await body(c, processChange);
    const process = get<RunRow>('SELECT * FROM process_runs WHERE board_id = ? AND card_id IS NULL ORDER BY id LIMIT 1', b.id);
    if (!process) throw fail(404, '이 보드에는 프로세스가 없습니다.');
    const [id = 0] = tx(db, () => changeProcess(process, change, c.get('user').id));
    sweepFiles();
    emit({ type: 'board', boardId: b.id });
    return c.json({ id });
  });

}
