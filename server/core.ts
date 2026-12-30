import { type Context, Hono } from 'hono';
import { Trash, TRASH_DAYS } from './trash.ts';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AuditAction, Board, BoardKind, FileInfo, ServerEvent, User } from '../shared/types.ts';
import type { Backups } from './backup.ts';
import type { StatementSync } from 'node:sqlite';
import type { Db } from './db.ts';
import { newToken } from './auth.ts';
import { FileStore } from './files.ts';
import { FileTexts } from './fileText.ts';
import { GuideBatch } from './guides.ts';
import { AutoLabels } from './labels.ts';
import type { LlmConfig } from './llm.ts';
import { ReportDrafts } from './reportDrafts.ts';
import { MeaningIndex } from './meaning.ts';
import type { BoardRow, CardRow, FileRow, Tables, UserRow } from './rows.ts';

/** `token`: what the request was let in with when it was an API token, and not the login of a browser. */
export type Env = { Variables: { user: User; token?: { id: number; canWrite: boolean } } };
export type App = Hono<Env>;
/** What a query that joins or picks columns gives back. A whole row of one table has its type in rows.ts. */
export type Row = Record<string, any>;

export const DAY = 24 * 60 * 60 * 1000;
/** The header with which the server asks its own routes as someone: the secret, a space, and their id. */
export const INSIDE = 'x-mira-inside';

/** What the board that everyone has is called until they rename it. */
export const OWN_BOARD = '내 작업';

/** What is said when something asked for by its number is not there, or not there for whoever asks. */
export const CARD_GONE = '카드를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const PARENT_GONE = '상위 카드를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const COLUMN_GONE = '컬럼을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const LABEL_GONE = '라벨을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const PROCESS_GONE = '프로세스 틀을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const VERSION_GONE = '버전을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const FILE_GONE = '파일을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const COMMENT_GONE = '댓글을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const BOARD_GONE = '보드를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const MEMBER_GONE = '팀원을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
export const AGENT_GONE = 'AI 에이전트를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';

/**
 * An error to answer with. A message with numbers or names in it has them as {0}, {1} in `message` and their values in
 * `values`: whoever asks gets the message filled in, and the page also its wording and the values, to say it in the
 * language it is in.
 */
export const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502 | 507, message: string, values?: Record<string, string | number>) =>
  new HTTPException(status, {
    message: values ? message.replace(/\{(\w+)\}/g, (all, key) => (Object.hasOwn(values, key) ? String(values[key]) : all)) : message,
    cause: values && { template: message, values },
  });
/** The wording and values of an error made with values. */
export const wordingOf = (e: HTTPException) => (e.cause && typeof e.cause === 'object' && 'template' in e.cause ? (e.cause as { template: string; values: Record<string, string | number> }) : undefined);

/**
 * Statements of a database, compiled once and kept: for most of them compiling costs many times what running them
 * does, as checking the login of each open page for each change. The ones used last, up to a limit, as a few are made
 * of lists of any length.
 */
const STATEMENTS = 1000;
const compiled = new WeakMap<Db, Map<string, StatementSync>>();
export function prepared(db: Db, sql: string): StatementSync {
  let kept = compiled.get(db);
  if (!kept) compiled.set(db, (kept = new Map()));
  let statement = kept.get(sql);
  if (statement) kept.delete(sql); // to be the newest again
  else statement = db.prepare(sql);
  kept.set(sql, statement);
  if (kept.size > STATEMENTS) kept.delete(kept.keys().next().value!);
  return statement;
}

/** The database and what every part of the server does with it. `filesDir` is where attached files are kept. */
export function makeCore(db: Db, filesDir: string, llm: LlmConfig, backups?: Backups) {
  /** Open pages, and who is looking at each. */
  const listeners = new Map<(e: ServerEvent) => void, number>();
  /** Who closed their last page, until when they still count as there: a page that loads again is not one gone. */
  const gone = new Map<number, number>();
  /** Who has Mira Task open now, as the green dot by their picture shows: a page open, or one closed a moment ago. */
  const online = () => {
    const ids = new Set(listeners.values());
    const now = Date.now();
    for (const [id, until] of gone) {
      if (until <= now) gone.delete(id);
      else ids.add(id);
    }
    return ids;
  };
  const get = <T = Row>(sql: string, ...args: any[]) => prepared(db, sql).get(...args) as T | undefined;
  const all = <T = Row>(sql: string, ...args: any[]) => prepared(db, sql).all(...args) as T[];
  /** A whole row of a table by its id. */
  const rowOf = <T extends keyof Tables>(table: T, id: unknown) => get<Tables[T]>(`SELECT * FROM ${table} WHERE id = ?`, id);
  const run = (sql: string, ...args: any[]) => prepared(db, sql).run(...args);
  const insert = (sql: string, ...args: any[]) => Number(run(sql, ...args).lastInsertRowid);
  const meaning = new MeaningIndex(db, llm);
  const emit = (e: ServerEvent) => {
    listeners.forEach((_, send) => send(e));
    if (e.type !== 'board') return;
    meaning.boardChanged(e.boardId);
    autoLabels.cardsChanged();
  };
  const autoLabels = new AutoLabels(db, llm, (texts) => meaning.embed(texts, 60_000), (boardId) => emit({ type: 'board', boardId }));
  const batch = new GuideBatch(db, llm, () => emit({ type: 'guide' }));
  // Only told to the pages, as no card has changed.
  const reportDrafts = new ReportDrafts(db, llm, (boardId) => listeners.forEach((_, send) => send({ type: 'board', boardId })));
  const emitNotices = (to: number) => listeners.forEach((userId, send) => userId === to && send({ type: 'notices' }));
  const now = () => new Date().toISOString();
  /** Writes down what was done to an account or to who may join, for admins to look up. */
  const audit = (actorId: number | null, action: AuditAction, userId: number | null = null, detail = '') =>
    db.prepare('INSERT INTO audit_log (at, actor_id, action, user_id, detail) VALUES (?, ?, ?, ?, ?)').run(now(), actorId, action, userId, detail);
  /** Lets the server ask its own routes for what one person sees, as the AI does when it sums up a board for them. Never leaves the process. */
  const inside = newToken();

  const files = new FileStore(filesDir);
  const fileTexts = new FileTexts(db, (id) => files.path(id));
  /** Files go from disk after the cards and people they belonged to. */
  const sweepFiles = () =>
    files.sweep(new Set(all(
      // Also those of cards in the trash, which may be put back.
      'SELECT id FROM files UNION SELECT image FROM users WHERE image IS NOT NULL UNION SELECT value FROM card_trash, json_each(card_trash.file_ids)',
    ).map((r) => r.id as string)));
  /** Deleted cards, kept for a while to be put back. Those older than that are let go, with their files. */
  const trash = new Trash(db);
  const emptyTrash = () => {
    if (db.prepare('DELETE FROM card_trash WHERE deleted_at < ?').run(new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString()).changes) sweepFiles();
  };
  emptyTrash();
  sweepFiles();
  /** Puts a card in the trash of its board, with its subtasks and all that hung on them, and deletes it. */
  const toTrash = (card: CardRow, userId: number) => {
    const snapshot = trash.take([card.id]);
    run(
      'INSERT INTO card_trash (board_id, card_id, number, title, subtasks, deleted_by, deleted_at, file_ids, snapshot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      card.board_id, card.id, card.number, card.title, (snapshot.cards?.length ?? 1) - 1, userId, new Date().toISOString(),
      JSON.stringify((snapshot.files ?? []).map((f) => f.id)), JSON.stringify(snapshot),
    );
    run('DELETE FROM cards WHERE id = ?', card.id);
  };

  /** Updates only the given fields. Keys come from code, never from the request. */
  function patch<T extends keyof Tables>(table: T, id: Tables[T] extends { id: infer K } ? K : never, fields: Partial<Tables[T]>) {
    const keys = (Object.keys(fields) as (keyof Tables[T] & string)[]).filter((k) => fields[k] !== undefined);
    if (!keys.length) return;
    run(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => fields[k]), id);
  }

  async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (parsed.success) return parsed.data;
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    const messages: Record<string, string> = {
      email: '이메일 형식을 확인해 주세요.',
      password: '비밀번호는 8자 이상이어야 합니다.',
      name: '이름을 입력해 주세요. 너무 길면 줄여 주세요.',
      title: '제목은 1자 이상 300자 이하로 입력해 주세요.',
      dueDate: '종료일 형식을 확인해 주세요.',
    };
    throw fail(400, messages[field] ?? '입력한 내용을 확인해 주세요.');
  }

  /** Loads a row by the numeric :id in the URL. */
  function row<T extends keyof Tables>(c: Context, table: T, gone: string): Tables[T] {
    const found = rowOf(table, Number(c.req.param('id')) || 0);
    if (!found) throw fail(404, gone);
    return found;
  }
  const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, email: r.is_agent ? '' : r.email, role: r.role as User['role'], active: !!r.active, image: r.image, isAgent: !!r.is_agent, hasOtp: !!r.otp_secret, invitedBy: r.invited_by, isGuest: !!r.guest });
  const toFile = (r: FileRow): FileInfo => ({
    id: r.id, name: r.name, type: r.type, size: r.size, userId: r.user_id, createdAt: r.created_at,
  });
  /** Remembers what `f` gave for each key, while one request is answered. */
  const remembered = <K, V>(f: (key: K) => V) => {
    const seen = new Map<K, V>();
    return (key: K): V => {
      if (!seen.has(key)) seen.set(key, f(key));
      return seen.get(key)!;
    };
  };
  /** What a board is called for someone. Everyone has one that is called 내 작업 at first. */
  const nameOf = (board: Pick<BoardRow, 'name' | 'personal_of'>, userId: number): string => {
    if (!board.personal_of || board.personal_of === userId) return board.name;
    const owner = get('SELECT name FROM users WHERE id = ?', board.personal_of)!.name;
    return board.name === OWN_BOARD ? `${owner}의 작업` : `${owner}의 ${board.name}`;
  };
  const toBoard = (r: BoardRow): Board => ({ id: r.id, name: r.name, createdBy: r.created_by, isPublic: !!r.is_public, kind: (r.kind ?? 'tasks') as BoardKind, closedAt: r.closed_at ?? null, ...(r.manual && { isManual: true }) });

  return { db, llm, backups, inside, listeners, gone, online, get, all, rowOf, run, insert, meaning, emit, autoLabels, batch, reportDrafts, emitNotices, now, audit, files, fileTexts, sweepFiles, trash, emptyTrash, toTrash, patch, body, row, toUser, toFile, remembered, nameOf, toBoard };
}
export type Core = ReturnType<typeof makeCore>;
