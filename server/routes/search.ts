import type { Context } from 'hono';
import { z } from 'zod';
import { localDay } from '../../shared/dates.ts';
import { ANY_SPACING, searchWords, wordPattern } from '../../shared/search.ts';
import type { CardHit, SearchHit, SimilarHits } from '../../shared/types.ts';
import { seenCards } from '../access.ts';
import type { App, Env, Row } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { excerpt, shorten } from '../text.ts';

/** Finding cards across the boards. */
export function searchRoutes(app: App, x: Ctx) {
  const { get, all, meaning, nameOf, toStep, unfinishedBefore } = x;

  const HITS = `SELECT c.*, b.name AS board_name, b.personal_of, k.name AS column_name, k.color AS column_color, k.is_done, p.title AS parent_title,
      r.name AS run_name, r.steps AS run_steps
    FROM cards c JOIN boards b ON b.id = c.board_id JOIN columns k ON k.id = c.column_id
    LEFT JOIN cards p ON p.id = c.parent_id LEFT JOIN process_runs r ON r.id = c.run_id`;
  const toHit = (r: Row, userId: number): CardHit => ({
    id: r.id,
    number: r.number,
    title: r.title,
    boardId: r.board_id,
    boardName: nameOf({ name: r.board_name, personal_of: r.personal_of }, userId),
    columnName: r.column_name,
    columnColor: r.column_color,
    parentTitle: r.parent_title,
    isDone: !!r.is_done,
    priority: r.priority,
    dueDate: r.due_date,
    createdBy: r.created_by,
    assigneeId: r.assignee_id,
    process: toStep(r),
    waitsFor: r.run_id ? unfinishedBefore(r.id) : [],
  });

  /** What a search asks for: words, people as "@이름", and the filters beside the search field. */
  function readSearch(c: Context<Env>) {
    const q = (name: string) => c.req.query(name) ?? '';
    const conditions: string[] = [];
    const args: (string | number)[] = [];
    const must = (sql: string, ...values: (string | number)[]) => {
      conditions.push(sql);
      args.push(...values);
    };

    const people = all('SELECT id, name FROM users');
    const words = searchWords(q('q')).filter((w) => {
      if (w.length < 2 || w[0] !== '@') return true;
      const ids = people.filter((p) => p.name.toLowerCase().replace(/\s/g, '').includes(w.slice(1))).map((p) => p.id as number);
      if (w === '@나') ids.push(c.get('user').id);
      if (!ids.length) return true;
      must(`c.assignee_id IN (${ids.map(() => '?').join()})`, ...ids);
      return false;
    });

    if (Number(q('board'))) must('c.board_id = ?', Number(q('board')));
    if (q('assignee') === 'none') must('c.assignee_id IS NULL');
    else if (Number(q('assignee'))) must('c.assignee_id = ?', Number(q('assignee')));

    const isFirst = 'k.id = (SELECT id FROM columns WHERE board_id = c.board_id ORDER BY position LIMIT 1)';
    if (q('stage') === 'todo') must(`k.is_done = 0 AND ${isFirst}`);
    if (q('stage') === 'doing') must(`k.is_done = 0 AND NOT ${isFirst}`);
    if (q('stage') === 'done') must('k.is_done = 1');

    // The day where the person is, which the server may not share.
    const today = z.iso.date().safeParse(q('today')).data ?? localDay();
    if (q('due') === 'overdue') must('c.due_date < ? AND k.is_done = 0', today);
    if (q('due') === 'week') must("c.due_date BETWEEN ? AND date(?, '+7 day')", today, today);
    if (q('due') === 'none') must('c.due_date IS NULL');

    const isEmpty = !words.length && !conditions.length;
    const me = c.get('user').id;
    must(seenCards(me).sql, ...seenCards(me).args);
    // The manual is looked up by asking Mira, not among the work of the team, unless its board is the one searched.
    if (!Number(q('board'))) must('c.board_id NOT IN (SELECT id FROM boards WHERE manual IS NOT NULL)');

    const has = (column: string, word: string) =>
      word.length >= ANY_SPACING
        ? `instr(replace(replace(lower(${column}), ' ', ''), char(10), ''), ?) > 0`
        : `instr(lower(${column}), ?) > 0`;
    const number = words.length === 1 ? Number(/^#?(\d{1,9})$/.exec(words[0])?.[1] ?? 0) : 0;
    const inTitle = words.map((w) => has('c.title', w)).join(' AND ') || 'NULL'; // a bare number would mean a column
    const anywhere = words
      .map(
        (w) => `(${has('c.title', w)} OR ${has('c.body_text', w)}
          OR EXISTS (SELECT 1 FROM comments m WHERE m.card_id = c.id AND ${has('m.body', w)})
          OR EXISTS (SELECT 1 FROM files f WHERE f.card_id = c.id AND ${has('f.name', w)}))`,
      )
      .join(' AND ') || '1';
    return {
      words,
      number,
      inTitle,
      isEmpty,
      /** Whether a card has every word somewhere, or the number. */
      matches: { sql: `(c.number = ? OR (${anywhere}))`, args: [number, ...words.flatMap((w) => [w, w, w, w])] },
      allowed: { sql: conditions.map((s) => `(${s})`).join(' AND ') || '1', args },
    };
  }

  /** Cards that have every word somewhere in the title, body, comments or file names. */
  app.get('/api/search', (c) => {
    const { words, number, inTitle, isEmpty, matches, allowed } = readSearch(c);
    if (isEmpty) return c.json<SearchHit[]>([]);
    const order = words.length ? 'c.id DESC' : 'c.due_date IS NULL, c.due_date, c.id DESC';
    const rows = all(
      `${HITS} WHERE ${matches.sql} AND ${allowed.sql}
       ORDER BY c.number = ? DESC, (${inTitle}) DESC, k.is_done, ${order} LIMIT 30`,
      ...matches.args, ...allowed.args, number, ...words,
    );
    return c.json<SearchHit[]>(
      rows.map((r) => {
        const missing = words.find((w) => !new RegExp(wordPattern(w), 'i').test(r.title));
        if (!missing || r.number === number) return { ...toHit(r, c.get('user').id), excerpt: null };
        const places = [
          { from: 'body' as const, texts: [r.body_text as string] },
          { from: 'comment' as const, texts: all('SELECT body AS text FROM comments WHERE card_id = ? ORDER BY id DESC', r.id).map((m) => m.text as string) },
          { from: 'file' as const, texts: all('SELECT name AS text FROM files WHERE card_id = ?', r.id).map((f) => f.text as string) },
        ];
        for (const { from, texts } of places) {
          for (const t of texts) {
            const text = excerpt(t, missing);
            if (text) return { ...toHit(r, c.get('user').id), excerpt: { from, text } };
          }
        }
        return { ...toHit(r, c.get('user').id), excerpt: null };
      }),
    );
  });

  /** Cards about the same thing in other words. Null when the model for it is not there. */
  app.get('/api/search/similar', async (c) => {
    const { words, number, matches, allowed } = readSearch(c);
    const text = words.join(' ');
    if (number || text.length < 2) return c.json<SearchHit[]>([]);
    const ids = new Set(
      all(`SELECT c.id FROM cards c JOIN columns k ON k.id = c.column_id WHERE NOT ${matches.sql} AND ${allowed.sql}`, ...matches.args, ...allowed.args)
        .map((r) => r.id as number),
    );
    const found = await meaning.find(text, (id) => ids.has(id), 5);
    if (!found) return c.json<SimilarHits>({ unavailable: meaning.unavailable });
    return c.json<SimilarHits>(
      found.flatMap(({ cardId, source, text }) => {
        const r = get(`${HITS} WHERE c.id = ?`, cardId);
        return r ? [{ ...toHit(r, c.get('user').id), excerpt: source === 'title' ? null : { from: source, text: shorten(text, 0, 90) } }] : [];
      }),
    );
  });

}
