import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BoardMoveResult } from '../shared/types.ts';
import type { Db } from './db.ts';
import { SCHEMA, tx } from './db.ts';
import { SPACE_FLOOR } from './files.ts';
import { Bytes, COST, type Cost, DAMAGED, type Entry, MoveError, NOT_MOVE, pack, seal, unseal } from './move.ts';

/**
 * Moving one board to another server, as its owner does: its columns, labels, cards or pages with their comments,
 * subtasks, versions and attached files, its guide and its weekly report, in a file locked with a passphrase in the
 * way of a whole server's move (move.ts). The people in it are taken to the ones of the same address there.
 *
 * A board is given a move id the first time it goes. Moved again, it changes the board it became, which keeps who
 * may see and work on it there; so a board written on one server, such as a manual, is brought up to date on another.
 */

export const BOARD_FORMAT = 1;
const KEEP = 60 * 60_000;
/** The rows, without the files, which are read whole. */
const DATA_MAX = 256 * 1024 ** 2;

export const NOT_BOARD = 'Mira Task 보드 파일이 아닙니다. 다른 서버의 보드 메뉴 → 다른 서버로 옮기기에서 만든 파일을 올려 주세요.';
const SERVER_FILE = '서버 전체의 이사용 파일입니다. 관리 → 이사 → 다른 서버에서 가져오기로 가져와 주세요.';
const NEWER = '이 파일은 더 새 버전({0})의 Mira Task에서 만들었습니다. 이 서버를 먼저 그 버전 이상으로 올린 뒤 다시 가져와 주세요.';
const NO_ROOM = '디스크 공간이 모자랍니다. 첨부파일만 {0} MB이고, 서버 디스크에는 그보다 {1} GB 넘게 남아 있어야 합니다.';

export interface BoardManifest {
  kind: 'mira-board';
  format: number;
  /** Of the app that made it. */
  version: string;
  schema: number;
  at: string;
  /** Who the board is, across servers. */
  moveId: string;
  name: string;
  boardKind: string;
  cards: number;
  comments: number;
  files: number;
  /** Of the files. */
  bytes: number;
  /** Links between its cards and cards of other boards, which do not come along. */
  linksLeft: number;
  /** Files the database names that were not on the disk any more. */
  missing: number;
}

/** Someone the board names: who made, wrote, did or commented on something on it. */
export interface MovedPerson {
  id: number;
  name: string;
  email: string;
  isAgent: boolean;
}

type Row = Record<string, unknown>;

/** What a board file holds, apart from its files and the snapshots of documents. */
interface BoardData {
  /** Where the server that made it was opened, to know its own links to the board. */
  origins: string[];
  board: Row;
  people: MovedPerson[];
  columns: Row[];
  labels: Row[];
  runs: Row[];
  cards: Row[];
  cardLabels: Row[];
  links: Row[];
  comments: Row[];
  assignees: Row[];
  files: Row[];
  fileTexts: Row[];
  versions: Row[];
  /** Without their bytes, which are entries `docs/<id>`. */
  documents: Row[];
  guide: Row | null;
  reportNotes: Row[];
  workReport: Row | null;
}

const IN_BOARD = 'SELECT id FROM cards WHERE board_id = ?';

/** The board as it is at one moment: its rows, and which files and snapshots go with them. */
function readBoard(db: Db, boardId: number, origins: string[]): BoardData {
  const all = (sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as never[])) as Row[];
  db.exec('BEGIN');
  try {
    const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as Row;
    const cards = all('SELECT * FROM cards WHERE board_id = ? ORDER BY id', boardId);
    const runs = all('SELECT * FROM process_runs WHERE board_id = ?', boardId);
    const data: BoardData = {
      origins,
      board,
      people: [],
      columns: all('SELECT * FROM columns WHERE board_id = ?', boardId),
      labels: all('SELECT * FROM labels WHERE board_id = ?', boardId),
      runs,
      cards,
      cardLabels: all(`SELECT * FROM card_labels WHERE card_id IN (${IN_BOARD})`, boardId),
      links: all(`SELECT * FROM card_links WHERE card_id IN (${IN_BOARD}) AND after_id IN (${IN_BOARD})`, boardId, boardId),
      comments: all(`SELECT * FROM comments WHERE card_id IN (${IN_BOARD})`, boardId),
      assignees: all(`SELECT * FROM card_assignees WHERE card_id IN (${IN_BOARD})`, boardId),
      files: all(`SELECT * FROM files WHERE card_id IN (${IN_BOARD})`, boardId),
      fileTexts: all(`SELECT t.* FROM file_texts t JOIN files f ON f.id = t.file_id WHERE f.card_id IN (${IN_BOARD})`, boardId),
      versions: all(`SELECT * FROM card_versions WHERE card_id IN (${IN_BOARD})`, boardId),
      documents: all(`SELECT id, card_id, user_id, saved_at, digest FROM document_versions WHERE card_id IN (${IN_BOARD})`, boardId),
      guide: (db.prepare('SELECT * FROM guides WHERE board_id = ?').get(boardId) as Row | undefined) ?? null,
      reportNotes: all(`SELECT * FROM report_notes WHERE card_id IN (${IN_BOARD})`, boardId),
      workReport: (db.prepare('SELECT * FROM work_reports WHERE board_id = ?').get(boardId) as Row | undefined) ?? null,
    };
    const ids = new Set<number>();
    const add = (v: unknown) => typeof v === 'number' && ids.add(v);
    add(board.created_by);
    for (const c of cards) [c.created_by, c.assignee_id].forEach(add);
    for (const r of runs) add(r.started_by);
    for (const r of [...data.comments, ...data.files, ...data.reportNotes, ...data.documents]) add(r.user_id);
    for (const r of data.assignees) [r.user_id, r.actor_id].forEach(add);
    for (const v of data.versions) {
      add(v.user_id);
      for (const w of writersOf(v.writers)) add(w);
    }
    add(data.guide?.updated_by);
    add(data.workReport?.updated_by);
    data.people = [...ids].map((id) => db.prepare('SELECT id, name, email, is_agent FROM users WHERE id = ?').get(id) as Row | undefined)
      .filter((u) => !!u)
      .map((u) => ({ id: u.id as number, name: u.name as string, email: u.is_agent ? '' : String(u.email), isAgent: !!u.is_agent }));
    return data;
  } finally {
    db.exec('COMMIT');
  }
}

function writersOf(raw: unknown): number[] {
  try {
    const list = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(list) ? list.filter((n): n is number => typeof n === 'number') : [];
  } catch {
    return [];
  }
}

/** Whether a board may go: not someone's own board, nor the one of their 시작하기. */
export const isMovable = (board: { personal_of: number | null; tutorial_of: number | null }) => !board.personal_of && !board.tutorial_of;

/**
 * Writes the board `boardId` into `to`, locked with `passphrase`, giving it its move id first if it has none.
 * `fileOf` says where an attached file lies.
 */
export async function boardOut(db: Db, boardId: number, fileOf: (id: string) => string, to: string, passphrase: string, version: string, origins: string[], cost: Cost = COST): Promise<BoardManifest> {
  db.prepare('UPDATE boards SET move_id = ? WHERE id = ? AND move_id IS NULL').run(randomUUID(), boardId);
  const data = readBoard(db, boardId, origins);
  const missing = data.files.filter((f) => !existsSync(fileOf(String(f.id))));
  if (missing.length) {
    const gone = new Set(missing.map((f) => f.id));
    data.files = data.files.filter((f) => !gone.has(f.id));
    data.fileTexts = data.fileTexts.filter((t) => !gone.has(t.file_id));
  }
  const manifest: BoardManifest = {
    kind: 'mira-board', format: BOARD_FORMAT, version, schema: SCHEMA, at: new Date().toISOString(),
    moveId: String(data.board.move_id), name: String(data.board.name), boardKind: String(data.board.kind ?? 'tasks'),
    cards: data.cards.length, comments: data.comments.length, files: data.files.length,
    bytes: data.files.reduce((sum, f) => sum + statSync(fileOf(String(f.id))).size, 0),
    linksLeft: Number((db.prepare(`SELECT COUNT(*) AS n FROM card_links WHERE (card_id IN (${IN_BOARD})) != (after_id IN (${IN_BOARD}))`).get(boardId, boardId) as { n: number }).n),
    missing: missing.length,
  };
  const snapshot = db.prepare('SELECT bytes FROM document_versions WHERE id = ?');
  const entries: Entry[] = [
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
    { name: 'board.json', data: Buffer.from(JSON.stringify(data)) },
    ...data.documents.map((d) => ({ name: `docs/${d.id}`, data: Buffer.from((snapshot.get(d.id as number) as { bytes: Uint8Array }).bytes) })),
    ...data.files.map((f) => ({ name: `files/${f.id}`, path: fileOf(String(f.id)) })),
  ];
  const part = `${to}.part`;
  try {
    await pipeline(Readable.from(seal(pack(entries), passphrase, cost)), createWriteStream(part, { mode: 0o600 }));
    renameSync(part, to);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
  return manifest;
}

const FILE_NAME = /^files\/([A-Za-z0-9_-]{1,100})$/;
const DOC_NAME = /^docs\/(\d{1,15})$/;

/** A board file unlocked and checked, in a folder of its own, waiting to be put in. */
export interface StagedBoard {
  dir: string;
  manifest: BoardManifest;
  data: BoardData;
}

const isRows = (v: unknown) => Array.isArray(v) && v.every((r) => r && typeof r === 'object' && !Array.isArray(r));

/** Unlocks a file of `boardOut` into `dir` and checks all of it. Nothing is left behind when anything is wrong. */
export async function receiveBoard(sealed: AsyncIterable<Uint8Array>, passphrase: string, dir: string): Promise<StagedBoard> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'files'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, 'docs'), { recursive: true, mode: 0o700 });
  try {
    const bytes = new Bytes(unseal(sealed, passphrase));
    let manifest: BoardManifest | null = null;
    let data: BoardData | null = null;
    const files = new Set<string>();
    const docs = new Set<string>();
    let total = 0;
    for (;;) {
      const length = (await bytes.need(2)).readUInt16BE();
      if (length === 0) break;
      const name = (await bytes.need(length)).toString('utf8');
      const size = Number((await bytes.need(8)).readBigUInt64BE());
      if (!manifest) {
        if (name !== 'manifest.json' || size > 64 * 1024) throw new MoveError(DAMAGED);
        const m = JSON.parse((await bytes.need(size)).toString('utf8')) as BoardManifest | { kind?: string };
        if (m.kind === 'mira-move') throw new MoveError(SERVER_FILE);
        if (m.kind !== 'mira-board' || (m as BoardManifest).format !== BOARD_FORMAT) throw new MoveError(NOT_BOARD);
        manifest = m as BoardManifest;
        if (manifest.schema > SCHEMA) throw new MoveError(NEWER, { 0: String(manifest.version) });
        if (typeof manifest.moveId !== 'string' || !/^[\w-]{8,64}$/.test(manifest.moveId)) throw new MoveError(DAMAGED);
        const s = statfsSync(dir);
        if (s.bavail * s.bsize - manifest.bytes < SPACE_FLOOR) {
          throw new MoveError(NO_ROOM, { 0: Math.ceil(manifest.bytes / 1024 ** 2), 1: Math.round(SPACE_FLOOR / 1024 ** 3) });
        }
        continue;
      }
      if (!data) {
        if (name !== 'board.json' || size > DATA_MAX) throw new MoveError(DAMAGED);
        data = JSON.parse((await bytes.need(size)).toString('utf8')) as BoardData;
        const lists = ['people', 'columns', 'labels', 'runs', 'cards', 'cardLabels', 'links', 'comments', 'assignees', 'files', 'fileTexts', 'versions', 'documents', 'reportNotes'] as const;
        if (!data || typeof data.board !== 'object' || !data.board || !lists.every((k) => isRows(data![k])) || !Array.isArray(data.origins)) throw new MoveError(DAMAGED);
        if (data.cards.length !== manifest.cards || data.files.length !== manifest.files) throw new MoveError(DAMAGED);
        continue;
      }
      const file = name.match(FILE_NAME);
      const doc = name.match(DOC_NAME);
      let path: string;
      if (file && !files.has(file[1]) && data.files.some((f) => f.id === file[1])) {
        files.add(file[1]);
        total += size;
        if (total > manifest.bytes) throw new MoveError(DAMAGED);
        path = join(dir, 'files', file[1]);
      } else if (doc && !docs.has(doc[1]) && data.documents.some((d) => String(d.id) === doc[1])) {
        docs.add(doc[1]);
        path = join(dir, 'docs', doc[1]);
      } else throw new MoveError(DAMAGED);
      await pipeline(Readable.from(bytes.stream(size)), createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    }
    if (!(await bytes.isAtEnd()) || !manifest || !data || files.size !== manifest.files || total !== manifest.bytes || docs.size !== data.documents.length) throw new MoveError(DAMAGED);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
    writeFileSync(join(dir, 'board.json'), JSON.stringify(data));
    return { dir, manifest, data };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    if (e instanceof SyntaxError) throw new MoveError(DAMAGED);
    if (e instanceof MoveError && e.message === NOT_MOVE) throw new MoveError(NOT_BOARD);
    throw e;
  }
}

/** Puts `row` into `table`, by the columns that this server's table has: one from an older server has its defaults. */
function insertInto(db: Db, table: string, row: Row): number {
  const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  const keys = Object.keys(row).filter((k) => have.has(k) && row[k] !== undefined);
  const result = db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...(keys.map((k) => row[k]) as never[]));
  return Number(result.lastInsertRowid);
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What changes in the text of what was moved: links to the board where it was, by its address there or by path,
 * lead to the board it became; a file that had to take another id is named by that one.
 */
export function textMover(oldBoard: number, newBoard: number, origins: string[], fileIds: Map<string, string>) {
  const hosts = origins.map((o) => o.trim().replace(/\/+$/, '')).filter((o) => /^https?:\/\/[^\s/"'<>]+$/.test(o)).map(escaped);
  const link = new RegExp(`(^|[^\\w/.-])(?:${hosts.length ? `(?:${hosts.join('|')})` : '(?!)'})?/b/${oldBoard}(?=[/"'\\s)?#<\\]\\\\]|$)`, 'g');
  const renamed = [...fileIds].filter(([a, b]) => a !== b);
  return (text: unknown) => {
    if (typeof text !== 'string') return text;
    let out = text.replace(link, `$1/b/${newBoard}`);
    // An id is random and long: wherever it is written, as a path or as the file of a picture, it is that file.
    for (const [from, to] of renamed) out = out.replaceAll(from, to);
    return out;
  };
}


/**
 * Puts a staged board in: a new board, owned by `by`, or in place of what `replace` holds, which keeps its name of
 * who may see and work on it. `people` says who here each one of the file is; anyone else is `by`. `store` puts the
 * files where attached files lie, from where they were staged, keeping their ids where no other file has them.
 */
export function putBoard(db: Db, staged: StagedBoard, by: number, people: Map<number, number>, replace: number | null, store: { has: (id: string) => boolean; put: (id: string, from: string) => void }): BoardMoveResult {
  const { data, manifest, dir } = staged;
  const who = (id: unknown) => (typeof id === 'number' ? (people.get(id) ?? by) : null);
  const whoMust = (id: unknown) => who(id) ?? by;
  const now = new Date().toISOString();

  // Files first: should the rest fail, what is not named by any card is swept away.
  const fileIds = new Map<string, string>();
  const taken = db.prepare(`SELECT 1 FROM files WHERE id = ? AND card_id NOT IN (${IN_BOARD})`);
  for (const f of data.files) {
    const id = String(f.id);
    // An id is for one file: the same one of an earlier move is the same file, one of another card here is not.
    const own = !taken.get(id, replace ?? -1);
    const final = own ? id : randomBytes(16).toString('hex');
    fileIds.set(id, final);
    if (!(own && store.has(final))) store.put(final, join(dir, 'files', id));
  }

  return tx(db, () => {
    let boardId: number;
    const b = data.board;
    const kind = b.kind === 'docs' ? 'docs' : 'tasks';
    if (replace !== null) {
      boardId = replace;
      db.prepare('DELETE FROM card_trash WHERE board_id = ?').run(boardId);
      db.prepare('DELETE FROM cards WHERE board_id = ?').run(boardId);
      db.prepare('DELETE FROM process_runs WHERE board_id = ?').run(boardId);
      db.prepare('DELETE FROM columns WHERE board_id = ?').run(boardId);
      db.prepare('DELETE FROM labels WHERE board_id = ?').run(boardId);
      db.prepare('DELETE FROM guides WHERE board_id = ?').run(boardId);
      db.prepare('DELETE FROM work_reports WHERE board_id = ?').run(boardId);
      db.prepare('DELETE FROM summaries WHERE board_id = ?').run(boardId);
      db.prepare('UPDATE boards SET name = ?, kind = ?, next_number = ?, closed_at = ?, move_id = ? WHERE id = ?')
        .run(String(b.name), kind, Number(b.next_number) || 1, (b.closed_at as string | null) ?? null, manifest.moveId, boardId);
    } else {
      const known = db.prepare('SELECT 1 FROM boards WHERE move_id = ?').get(manifest.moveId);
      boardId = insertInto(db, 'boards', {
        name: b.name, next_number: b.next_number, created_by: by, created_at: now, is_public: Number(!!b.is_public), kind,
        closed_at: b.closed_at ?? null, move_id: known ? null : manifest.moveId,
      });
      db.prepare("INSERT INTO board_members (board_id, user_id, role) VALUES (?, ?, 'owner')").run(boardId, by);
    }
    const text = textMover(Number(b.id), boardId, data.origins.map(String), fileIds);

    const columns = new Map<unknown, number>();
    for (const c of data.columns) columns.set(c.id, insertInto(db, 'columns', { ...c, id: undefined, board_id: boardId }));
    const labels = new Map<unknown, number>();
    for (const l of data.labels) labels.set(l.id, insertInto(db, 'labels', { ...l, id: undefined, board_id: boardId }));
    const runs = new Map<unknown, number>();
    for (const r of data.runs) runs.set(r.id, insertInto(db, 'process_runs', { ...r, id: undefined, board_id: boardId, process_id: null, started_by: whoMust(r.started_by), card_id: null }));
    const firstColumn = columns.values().next().value;
    if (firstColumn === undefined && data.cards.length) throw new MoveError(DAMAGED);

    const cards = new Map<unknown, number>();
    for (const c of data.cards) {
      cards.set(c.id, insertInto(db, 'cards', {
        ...c, id: undefined, board_id: boardId, column_id: columns.get(c.column_id) ?? firstColumn,
        parent_id: null, page_parent_id: null, run_id: runs.get(c.run_id) ?? null,
        created_by: whoMust(c.created_by), assignee_id: who(c.assignee_id),
        description: text(c.description), body_text: text(c.body_text),
      }));
    }
    const family = db.prepare('UPDATE cards SET parent_id = ?, page_parent_id = ? WHERE id = ?');
    for (const c of data.cards) {
      if (c.parent_id == null && c.page_parent_id == null) continue;
      family.run(cards.get(c.parent_id) ?? null, cards.get(c.page_parent_id) ?? null, cards.get(c.id)!);
    }
    for (const r of data.runs) if (r.card_id != null && cards.has(r.card_id)) db.prepare('UPDATE process_runs SET card_id = ? WHERE id = ?').run(cards.get(r.card_id)!, runs.get(r.id)!);

    const card = (id: unknown) => cards.get(id);
    for (const l of data.cardLabels) if (card(l.card_id) && labels.has(l.label_id)) insertInto(db, 'card_labels', { ...l, card_id: card(l.card_id), label_id: labels.get(l.label_id) });
    for (const l of data.links) if (card(l.card_id) && card(l.after_id)) insertInto(db, 'card_links', { ...l, card_id: card(l.card_id), after_id: card(l.after_id) });
    for (const m of data.comments) if (card(m.card_id)) insertInto(db, 'comments', { ...m, id: undefined, card_id: card(m.card_id), user_id: whoMust(m.user_id), body: text(m.body) });
    for (const a of data.assignees) if (card(a.card_id)) insertInto(db, 'card_assignees', { ...a, id: undefined, card_id: card(a.card_id), user_id: who(a.user_id), actor_id: who(a.actor_id) });
    for (const f of data.files) if (card(f.card_id)) insertInto(db, 'files', { ...f, id: fileIds.get(String(f.id)), card_id: card(f.card_id), user_id: whoMust(f.user_id) });
    for (const t of data.fileTexts) if (fileIds.has(String(t.file_id))) insertInto(db, 'file_texts', { ...t, file_id: fileIds.get(String(t.file_id)) });
    for (const v of data.versions) {
      if (!card(v.card_id)) continue;
      insertInto(db, 'card_versions', { ...v, id: undefined, card_id: card(v.card_id), user_id: who(v.user_id), description: text(v.description), writers: JSON.stringify(writersOf(v.writers).map((w) => whoMust(w))) });
    }
    for (const d of data.documents) {
      if (!card(d.card_id)) continue;
      insertInto(db, 'document_versions', { ...d, id: undefined, card_id: card(d.card_id), user_id: who(d.user_id), bytes: readFileSync(join(dir, 'docs', String(d.id))) });
    }
    if (data.guide) insertInto(db, 'guides', { ...data.guide, board_id: boardId, updated_by: who(data.guide.updated_by), text: text(data.guide.text), plain: text(data.guide.plain) });
    for (const n of data.reportNotes) if (card(n.card_id)) insertInto(db, 'report_notes', { ...n, card_id: card(n.card_id), user_id: who(n.user_id), body: text(n.body) });
    if (data.workReport) {
      // The other boards it takes cards from are of the server it came from.
      let settings = String(data.workReport.settings ?? '{}');
      try {
        settings = JSON.stringify({ ...JSON.parse(settings), sources: [] });
      } catch {}
      insertInto(db, 'work_reports', { ...data.workReport, board_id: boardId, settings, updated_by: who(data.workReport.updated_by) });
    }
    return { boardId, isReplaced: replace !== null, cards: data.cards.length };
  });
}

/** Board files waiting to be downloaded, and board files taken in waiting to be put in, each for an hour. */
export class BoardMoves {
  #dir: string;
  #made = new Map<string, { path: string; userId: number; name: string; size: number; until: number }>();
  #staged = new Map<string, { staged: StagedBoard; userId: number; until: number }>();
  #busy = false;
  constructor(dataDir: string) {
    this.#dir = join(dataDir, 'board-move');
    rmSync(this.#dir, { recursive: true, force: true }); // from before the server started again
  }

  /** Makes one at a time, in place of one that `userId` made before. */
  async make(userId: number, write: (to: string) => Promise<BoardManifest>) {
    if (this.#busy) throw new MoveError('다른 보드 파일을 만들거나 가져오는 중입니다. 잠시 뒤에 다시 시도해 주세요.');
    this.#busy = true;
    try {
      this.#sweep(userId);
      mkdirSync(join(this.#dir, 'out'), { recursive: true, mode: 0o700 });
      const token = randomBytes(24).toString('base64url');
      const path = join(this.#dir, 'out', `${token}.mira`);
      const manifest = await write(path);
      const name = `${manifest.name.replace(/[\x00-\x1f\\/:*?"<>|]/g, '_').slice(0, 60) || 'board'}-${manifest.at.slice(0, 10)}.mira`;
      const size = statSync(path).size;
      this.#made.set(token, { path, userId, name, size, until: Date.now() + KEEP });
      setTimeout(() => this.#sweep(), KEEP + 1000).unref();
      return { token, name, size, manifest };
    } finally {
      this.#busy = false;
    }
  }

  /** The file behind `token`, for the one who made it. */
  made(token: string, userId: number) {
    const made = this.#made.get(token);
    return made && made.userId === userId && made.until > Date.now() && existsSync(made.path) ? made : null;
  }

  /** Takes a file in for `userId`, in place of one they took in before and did not put in. */
  async stage(userId: number, take: (dir: string) => Promise<StagedBoard>) {
    if (this.#busy) throw new MoveError('다른 보드 파일을 만들거나 가져오는 중입니다. 잠시 뒤에 다시 시도해 주세요.');
    this.#busy = true;
    try {
      this.#sweep(userId);
      mkdirSync(join(this.#dir, 'in'), { recursive: true, mode: 0o700 });
      const token = randomBytes(24).toString('base64url');
      const staged = await take(join(this.#dir, 'in', token));
      this.#staged.set(token, { staged, userId, until: Date.now() + KEEP });
      setTimeout(() => this.#sweep(), KEEP + 1000).unref();
      return { token, staged };
    } finally {
      this.#busy = false;
    }
  }

  staged(token: string, userId: number) {
    const s = this.#staged.get(token);
    return s && s.userId === userId && s.until > Date.now() ? s.staged : null;
  }

  /** Lets go of what was taken in, once it has been put in or is not wanted. */
  drop(token: string) {
    const s = this.#staged.get(token);
    if (s) rmSync(s.staged.dir, { recursive: true, force: true });
    this.#staged.delete(token);
  }

  #sweep(userId?: number) {
    for (const [token, made] of this.#made) {
      if (made.until > Date.now() && made.userId !== userId) continue;
      rmSync(made.path, { force: true });
      this.#made.delete(token);
    }
    for (const [token, s] of this.#staged) {
      if (s.until > Date.now() && s.userId !== userId) continue;
      this.drop(token);
    }
  }
}

/** Whether a folder holds anything, for tests that the staging is let go. */
export const isEmptyDir = (dir: string) => !existsSync(dir) || readdirSync(dir).length === 0;
