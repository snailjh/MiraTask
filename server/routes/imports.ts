import { createHash } from 'node:crypto';
import { z } from 'zod';
import { countChecks, plainText, type RichNode } from '../../shared/richText.ts';
import { BOARD_KINDS, LABEL_COLORS, MAX_FILE_MB, PRIORITIES } from '../../shared/types.ts';
import type { Context } from 'hono';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import { DiskFull, FileTooLarge } from '../files.ts';
import type { CardRow } from '../rows.ts';
import { dropSharedBody } from '../collab.ts';
import { email, richText, text } from '../schemas.ts';

/** What a card is called where it came from: a key of Jira, like I01CONSULT-12, the id of a Trello card, or a row of CSV. */
const issueKey = z.string().regex(/^[\w.:-]+$/).max(100);
/** Where a board is taken in from: a Jira by its address, a Trello board, or a CSV file. */
const source = z.union([z.url().max(300), z.enum(['trello', 'csv'])]);

/**
 * An issue of Jira as a card, made in the browser from the export: there the HTML of its body is read, which the server
 * has nothing to read with. Its comments are as they are to be posted, with who wrote them in Jira and when.
 */
const issue = z.object({
  key: issueKey,
  title: text(300),
  description: richText.nullable(),
  stage: z.enum(['todo', 'doing', 'done']),
  priority: z.enum(PRIORITIES),
  startDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
  doneDate: z.iso.date().nullable(),
  /** Of who it was given to in Jira, to give it to the same person here. */
  assignee: email.nullable(),
  comments: z.array(text(10_000)).max(5_000),
  /** The labels it had, by name: the board's own of that name, or a new one. */
  labels: z.array(z.object({ name: text(30), color: z.enum(LABEL_COLORS) })).max(20).optional(),
});

/**
 * A page of a space of Confluence, made in the browser from the export as the issues are. `parent` is the page it is
 * under there, which is sent before it; who wrote it is found by email, or by a name that one person here has.
 */
const page = z.object({
  key: issueKey,
  title: text(300),
  description: richText.nullable(),
  parent: issueKey.nullable(),
  position: z.number().int().min(0).max(1_000_000),
  author: z.object({ name: z.string().trim().max(100), email: email.nullable() }).nullable(),
  createdAt: z.iso.datetime({ offset: true }).nullable(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  comments: z.array(text(10_000)).max(5_000),
});

/**
 * Taking in a project of Jira, as the bookmarklet or the exporter of jira-to-dooray saved it, a board of Trello, or the
 * rows of a CSV file, into a board of its own: the page reads what was exported, and sends the cards as Jira's issues.
 * Admins only. It goes in parts that can each be sent again: what is in already, by its Jira key or the number of the
 * attachment, is left alone, so an import cut off goes on from where it was. Nobody is told of what it makes.
 */
export function importRoutes(app: App, x: Ctx) {
  const { db, get, all, run, insert, emit, now, audit, files, fileTexts, sweepFiles, requireAdmin, addBoard, columnsOf, lastPlace, mayBeGiven, noteAssignee, setParent, body, seesBoard, viewsOnly } = x;

  /** Whether the user works on the board an import goes into: who no longer may, or never did, adds nothing to it. */
  const worksOn = (boardId: number, userId: number) => seesBoard(boardId, userId) && !viewsOnly(boardId, userId);
  const importOf = (c: Context<Env>) => {
    const r = get('SELECT * FROM imports WHERE id = ? AND board_id IS NOT NULL', Number(c.req.param('id')) || 0);
    if (!r || !worksOn(r.board_id, c.get('user').id)) throw fail(404, '가져오던 보드가 없습니다. 처음부터 다시 가져와 주세요.');
    return r;
  };
  /** The latest import of a project, into a board that is still there and that the user works on, to go on with. */
  const resumable = (source: string, project: string, userId: number) =>
    all('SELECT * FROM imports WHERE source = ? AND project = ? AND board_id IS NOT NULL ORDER BY id DESC', source, project)
      .find((r) => worksOn(r.board_id, userId));
  /** What of it is in already: issue keys, and the numbers of attachments. */
  const doneOf = (importId: number, kind: 'issue' | 'file') =>
    all('SELECT source_id FROM import_items WHERE import_id = ? AND kind = ?', importId, kind).map((r) => r.source_id as string);
  /** A card it made, while it is on the board of the import: one moved since to another board is that board's. */
  const cardOfKey = (importId: number, key: string) =>
    get<CardRow>(
      `SELECT c.* FROM import_items i JOIN imports m ON m.id = i.import_id JOIN cards c ON c.id = i.card_id AND c.board_id = m.board_id
       WHERE i.import_id = ? AND i.kind = 'issue' AND i.source_id = ?`,
      importId, key,
    );
  const isIn = (importId: number, key: string) => !!get("SELECT 1 FROM import_items WHERE import_id = ? AND kind = 'issue' AND source_id = ?", importId, key);

  /** Whether a project was taken in before, into a board that is still there: then the import goes on in that board. */
  app.get('/api/imports/jira', (c) => {
    requireAdmin(c);
    const r = resumable(c.req.query('source') ?? '', c.req.query('project') ?? '', c.get('user').id);
    const found = r && get(
      `SELECT i.board_id, b.name, (SELECT COUNT(*) FROM import_items t WHERE t.import_id = i.id AND t.kind = 'issue') AS issues
       FROM imports i JOIN boards b ON b.id = i.board_id WHERE i.id = ?`,
      r.id,
    );
    return c.json(found ? { boardId: found.board_id, boardName: found.name, issues: found.issues } : null);
  });

  /** Starts, or goes on with, the import of a project. Once its board is deleted, it starts again with a new one. */
  app.post('/api/imports/jira', async (c) => {
    requireAdmin(c);
    const p = await body(c, z.object({ source, project: z.string().regex(/^[\w.:~-]+$/).max(100), name: text(60), kind: z.enum(BOARD_KINDS).optional() }));
    const me = c.get('user').id;
    const found = resumable(p.source, p.project, me);
    const id = found?.id ?? tx(db, () => insert('INSERT INTO imports (source, project, board_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)', p.source, p.project, addBoard(p.name, me, false, true, p.kind), me, now()));
    if (!found) emit({ type: 'boards' });
    const r = get('SELECT * FROM imports WHERE id = ?', id)!;
    return c.json({ id, boardId: r.board_id, isResumed: !!found, issues: doneOf(id, 'issue'), files: doneOf(id, 'file') });
  });

  app.post('/api/imports/:id/issues', async (c) => {
    requireAdmin(c);
    const r = importOf(c);
    const p = await body(c, z.object({ issues: z.array(issue).max(500) }));
    const me = c.get('user').id;
    const columns = columnsOf(r.board_id);
    const [first] = columns;
    const columnOf = { todo: first, doing: columns.find((k, i) => i > 0 && !k.isDone) ?? first, done: columns.find((k) => k.isDone) ?? columns.at(-1)! };
    let added = 0;
    tx(db, () => {
      for (const i of p.issues) {
        if (get("SELECT 1 FROM import_items WHERE import_id = ? AND kind = 'issue' AND source_id = ?", r.id, i.key)) continue;
        const person = i.assignee ? get('SELECT id FROM users WHERE lower(email) = ? AND active = 1 AND is_agent = 0', i.assignee) : undefined;
        const assignee = person && mayBeGiven(person.id, r.board_id) ? (person.id as number) : null;
        const { next_number: number } = get('UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS next_number', r.board_id)!;
        const column = columnOf[i.stage];
        const { done, total } = countChecks(i.description);
        const at = now();
        const card = insert(
          `INSERT INTO cards (board_id, column_id, number, title, description, body_text, check_done, check_total, priority, start_date, start_chosen,
             due_date, due_from, done_date, assignee_id, labels_chosen, position, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
          r.board_id, column.id, number, i.title, i.description ? JSON.stringify(i.description) : '', plainText(i.description), done, total, i.priority,
          i.startDate, Number(!!i.startDate), i.dueDate, i.dueDate ? at : null, i.stage === 'done' ? i.doneDate ?? i.dueDate ?? i.startDate : null,
          assignee, lastPlace(null, column.id), me, at, at,
        );
        if (assignee) noteAssignee(card, assignee, me);
        for (const m of i.comments) run('INSERT INTO comments (card_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', card, me, m, at);
        for (const [n, l] of (i.labels ?? []).entries()) {
          const label = get('SELECT id FROM labels WHERE board_id = ? AND name = ?', r.board_id, l.name)?.id
            ?? insert('INSERT INTO labels (board_id, name, color) VALUES (?, ?, ?)', r.board_id, l.name, l.color);
          run('INSERT OR IGNORE INTO card_labels (card_id, label_id, by_ai, position) VALUES (?, ?, 0, ?)', card, label, n);
        }
        run("INSERT INTO import_items (import_id, kind, source_id, card_id) VALUES (?, 'issue', ?, ?)", r.id, i.key, card);
        added++;
      }
    });
    if (added) emit({ type: 'board', boardId: r.board_id });
    return c.json({ added });
  });

  /** Pages of Confluence, into a board of documents, each under the page it was under there. */
  app.post('/api/imports/:id/pages', async (c) => {
    requireAdmin(c);
    const r = importOf(c);
    if (get<{ kind: string }>('SELECT kind FROM boards WHERE id = ?', r.board_id)?.kind !== 'docs') throw fail(400, '문서 보드에만 페이지를 가져올 수 있습니다.');
    const p = await body(c, z.object({ pages: z.array(page).max(500) }));
    const me = c.get('user').id;
    const [column] = columnsOf(r.board_id);
    const people = all<{ id: number; name: string; email: string }>('SELECT id, name, email FROM users WHERE active = 1 AND is_agent = 0');
    const writer = (a: z.infer<typeof page>['author']) => {
      const byEmail = a?.email && people.find((u) => u.email.toLowerCase() === a.email);
      const byName = a?.name ? people.filter((u) => u.name.trim() === a.name) : [];
      return byEmail ? byEmail.id : byName.length === 1 ? byName[0].id : me;
    };
    let added = 0;
    tx(db, () => {
      for (const i of p.pages) {
        const there = cardOfKey(r.id, i.key);
        if (there || isIn(r.id, i.key)) {
          // In before without the page it is under, as in a trial: under it now that it is here, if nobody moved it.
          const above = there && i.parent && there.page_parent_id === null ? cardOfKey(r.id, i.parent) : undefined;
          if (above) run('UPDATE cards SET page_parent_id = ?, page_position = ? WHERE id = ?', above.id, i.position, there!.id);
          continue;
        }
        const { next_number: number } = get('UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS next_number', r.board_id)!;
        const { done, total } = countChecks(i.description);
        const at = now();
        const parent = i.parent ? cardOfKey(r.id, i.parent) : undefined;
        const card = insert(
          `INSERT INTO cards (board_id, column_id, number, title, description, body_text, check_done, check_total, labels_chosen, position,
             page_parent_id, page_position, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
          r.board_id, column.id, number, i.title, i.description ? JSON.stringify(i.description) : '', plainText(i.description), done, total,
          lastPlace(null, column.id), parent?.id ?? null, i.position, writer(i.author), i.createdAt ?? at, i.updatedAt ?? i.createdAt ?? at,
        );
        for (const m of i.comments) run('INSERT INTO comments (card_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', card, me, m, at);
        run("INSERT INTO import_items (import_id, kind, source_id, card_id) VALUES (?, 'issue', ?, ?)", r.id, i.key, card);
        added++;
      }
    });
    if (added) emit({ type: 'board', boardId: r.board_id });
    return c.json({ added });
  });

  /** Sub-tasks under their issues, once all of them are in. One that cannot be, as under another sub-task, is left on its own. */
  app.post('/api/imports/:id/parents', async (c) => {
    requireAdmin(c);
    const r = importOf(c);
    const p = await body(c, z.object({ pairs: z.array(z.object({ key: issueKey, parent: issueKey })).max(20_000) }));
    let linked = 0;
    const failed: string[] = [];
    tx(db, () => {
      for (const { key, parent } of p.pairs) {
        const [card, above] = [cardOfKey(r.id, key), cardOfKey(r.id, parent)];
        if (!card || !above) {
          failed.push(key);
          continue;
        }
        if (card.parent_id === above.id) continue;
        try {
          setParent(card, above.id);
          linked++;
        } catch {
          failed.push(key);
        }
      }
    });
    if (linked) emit({ type: 'board', boardId: r.board_id });
    return c.json({ linked, failed });
  });

  /**
   * One attachment of an issue. The body of the request is the file. It is kept only when its SHA-256 is what the export
   * wrote down for it, so that a file broken on the way is not taken for the one in Jira.
   */
  app.post('/api/imports/:id/files', async (c) => {
    requireAdmin(c);
    const r = importOf(c);
    const key = issueKey.parse(c.req.query('key'));
    const attachment = z.string().regex(/^[0-9]+$/).max(30).parse(c.req.query('attachment'));
    // Confluence and Jira number their attachments each their own way: one of them is in an import.
    const sha256 = z.string().regex(/^[0-9a-f]{64}$/).parse(c.req.query('sha256'));
    const card = cardOfKey(r.id, key);
    if (!card) throw fail(404, '{0} 카드가 없어 첨부를 붙일 수 없습니다.', { 0: key });
    if (get("SELECT 1 FROM import_items WHERE import_id = ? AND kind = 'file' AND source_id = ?", r.id, attachment)) return c.json({ added: false });
    const max = MAX_FILE_MB * 1024 * 1024;
    if (Number(c.req.header('content-length')) > max) throw fail(413, '파일은 {0}MB까지 올릴 수 있습니다.', { 0: MAX_FILE_MB });
    const name = (c.req.query('name') ?? '').normalize('NFC').replace(/[\x00-\x1f/\\]/g, '').trim().slice(0, 200) || '파일';
    const type = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase().slice(0, 100) || 'application/octet-stream';
    let saved = '';
    try {
      await files.add(c.req.raw.body as any, max, (id, size) => {
        saved = id;
        tx(db, () => {
          run('INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?)', id, card.id, c.get('user').id, name, type, size, now());
          run("INSERT INTO import_items (import_id, kind, source_id, card_id, file_id) VALUES (?, 'file', ?, ?, ?)", r.id, attachment, card.id, id);
        });
      }, Number(c.req.header('content-length')) || 0);
    } catch (e) {
      if (e instanceof DiskFull) throw fail(507, '서버 디스크 공간이 모자라 첨부를 올릴 수 없습니다.');
      if (e instanceof FileTooLarge) throw fail(413, '파일은 {0}MB까지 올릴 수 있습니다.', { 0: MAX_FILE_MB });
      throw e;
    }
    const hash = createHash('sha256');
    for await (const chunk of files.read(saved)!.stream as any) hash.update(chunk);
    if (hash.digest('hex') !== sha256) {
      tx(db, () => {
        run('DELETE FROM files WHERE id = ?', saved);
        run("DELETE FROM import_items WHERE import_id = ? AND kind = 'file' AND source_id = ?", r.id, attachment);
      });
      sweepFiles();
      throw fail(400, '{0}의 첨부가 추출할 때와 달라 올리지 않았습니다. 파일을 다시 받아 주세요.', { 0: key });
    }
    fileTexts.add(saved);
    emit({ type: 'board', boardId: r.board_id });
    return c.json({ added: true });
  });

  /**
   * The pictures in the bodies of issues stand for attachments of Jira, or of Confluence, by their numbers until those
   * are in: then they show the files they became, in whichever issue they came. One whose file never came, as too
   * large, is its name. Links to pages of Confluence lead to the pages they became here, or else to Confluence.
   */
  const showPictures = (importId: number, boardId: number, source: string, project: string) => {
    const fileOf = new Map(
      all("SELECT i.source_id, f.id, f.name FROM import_items i JOIN files f ON f.id = i.file_id WHERE i.import_id = ? AND i.kind = 'file'", importId)
        .map((x) => [x.source_id as string, { file: x.id as string, name: x.name as string }]),
    );
    const cards = all<CardRow>(
      `SELECT c.* FROM import_items i JOIN imports m ON m.id = i.import_id JOIN cards c ON c.id = i.card_id AND c.board_id = m.board_id
       WHERE i.import_id = ? AND i.kind = 'issue'
         AND (instr(c.description, '"jira_') > 0 OR instr(c.description, '"confluence_') > 0 OR instr(c.description, '"/confluence-page/') > 0
           OR instr(c.description, '/pages/viewpage.action?pageId=') > 0 OR instr(c.description, '/display/') > 0)`,
      importId,
    );
    for (const card of cards) {
      const doc = JSON.parse(card.description) as RichNode;
      // To a page of Confluence: as the export wrote it, or as an import before this one left it, in Confluence.
      const away = `${source}/pages/viewpage.action?pageId=`;
      const linked = (mark: { type: string; attrs?: Record<string, unknown> }) => {
        const href = String(mark.attrs?.href ?? '');
        const id = mark.type === 'link' && (/^\/confluence-page\/(\d+)$/.exec(href)?.[1] ?? (href.startsWith(away) && /^\d+$/.test(href.slice(away.length)) ? href.slice(away.length) : null));
        // Or by its title, as the old addresses of Confluence have it: /display/<space>/<title>.
        const titled = mark.type === 'link' && !id && href.startsWith(`${source}/display/${project}/`) && href.slice(`${source}/display/${project}/`.length).split(/[?#]/)[0];
        if (titled) {
          let title = '';
          try {
            title = decodeURIComponent(titled.replace(/\+/g, ' '));
          } catch {}
          const found = title && all<{ number: number }>('SELECT number FROM cards WHERE board_id = ? AND title = ?', boardId, title);
          return found && found.length === 1 ? { ...mark, attrs: { ...mark.attrs, href: `/b/${boardId}/${found[0].number}` } } : mark;
        }
        if (!id) return mark;
        const here = cardOfKey(importId, id);
        return { ...mark, attrs: { ...mark.attrs, href: here ? `/b/${boardId}/${here.number}` : `${away}${id}` } };
      };
      const shown = (node: RichNode & { marks?: { type: string; attrs?: Record<string, unknown> }[] }): RichNode => {
        if (node.marks) node = { ...node, marks: node.marks.map(linked) };
        const jira = node.type === 'image' && /^(?:jira|confluence)_(\d+)$/.exec(String(node.attrs?.file ?? ''))?.[1];
        if (jira) {
          const file = fileOf.get(jira);
          return file ? { ...node, attrs: { ...node.attrs, ...file } } : { type: 'paragraph', content: [{ type: 'text', text: `[그림: ${node.attrs?.name || jira}]` }] };
        }
        return node.content ? { ...node, content: node.content.map(shown) } : node;
      };
      const next = shown(doc);
      run('UPDATE cards SET description = ?, body_text = ? WHERE id = ?', JSON.stringify(next), plainText(next), card.id);
      dropSharedBody(x, card.id);
    }
  };

  app.post('/api/imports/:id/finish', (c) => {
    requireAdmin(c);
    const r = importOf(c);
    tx(db, () => showPictures(r.id, r.board_id, r.source, r.project));
    const count = get("SELECT COUNT(*) AS n FROM import_items WHERE import_id = ? AND kind = 'issue'", r.id)!.n as number;
    run('UPDATE imports SET finished_at = ? WHERE id = ?', now(), r.id);
    const { name: board, kind } = get('SELECT name, kind FROM boards WHERE id = ?', r.board_id)!;
    const from = r.source === 'trello' ? 'Trello' : r.source === 'csv' ? 'CSV' : kind === 'docs' ? 'Confluence' : null;
    audit(c.get('user').id, from ? 'board-import' : 'jira-import', null, from ? `${from} · ${board} · ${count}건` : `${r.project} ${count}건`);
    emit({ type: 'boards' });
    emit({ type: 'board', boardId: r.board_id });
    return c.json({ ok: true, issues: count });
  });
}
