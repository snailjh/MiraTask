// 오메가: the record of how the world changes. Every change of a card, a comment, a label or who is in a board is written
// down by the database itself as it happens, by triggers, whatever code made it, with who did it: the one whose request
// it was, the AI, or the server by itself. Each line is a number of the world, which only grows. What is now is always
// read from the world itself; this says what it was and who changed it, of which the world keeps nothing.
//
// The triggers are TEMP: they live in the connection that the server opens (openDb) and go with it, so that another
// program opening the file, as sqlite3 or a restore, writes without them and without the functions they call.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync } from 'node:sqlite';

export type By = 'person' | 'ai' | 'system';
/** Who the writes being made now are by. Where nobody is, as at startup or in a timer, it is the server's. */
export interface Acting {
  userId: number | null;
  by: By;
}
export const acting = new AsyncLocalStorage<Acting>();

/** A line of the record, with the board it was on. */
export interface WorldEvent {
  id: number;
  at: string;
  actor_id: number | null;
  by: By;
  kind: 'card' | 'comment' | 'label' | 'member';
  action: string;
  board_id: number;
  board: string;
  card_id: number | null;
  card_number: number | null;
  card_title: string | null;
  user_id: number | null;
  field: string | null;
  before: string | null;
  after: string | null;
}

/** When, by the server's clock as the rest of it reads it, not SQLite's own: the same, but one clock to set. */
const AT = 'omega_now()';
const INTO = 'INSERT INTO main.world_events (at, actor_id, by, kind, action, board_id, card_id, card_number, card_title, user_id, field, before, after)';
/** Not the manual's board, which the server writes anew at startup. */
const ours = (board: string) => `NOT EXISTS (SELECT 1 FROM main.boards WHERE id = ${board} AND manual IS NOT NULL)`;
const nameOf = (user: string) => `(SELECT name FROM main.users WHERE id = ${user})`;
const byOf = (user: string) => `CASE WHEN (SELECT is_agent FROM main.users WHERE id = ${user}) = 1 THEN 'ai' ELSE 'person' END`;

/** A field of a card whose change is written down: as it is called, and how a value of it is told. */
const FIELDS: [column: string, field: string, value: (v: string) => string][] = [
  ['title', 'title', (v) => v],
  ['due_date', 'due', (v) => v],
  ['priority', 'priority', (v) => v],
  ['assignee_id', 'assignee', (v) => nameOf(v)],
  ['board_id', 'board', (v) => `(SELECT name FROM main.boards WHERE id = ${v})`],
];

const TRIGGERS = [
  // Cards: made, by whoever it says made it; deleted; moved to another column; and their fields.
  `CREATE TEMP TRIGGER omega_card_made AFTER INSERT ON main.cards WHEN ${ours('NEW.board_id')} BEGIN
     ${INTO} VALUES (${AT}, NEW.created_by, ${byOf('NEW.created_by')}, 'card', 'made', NEW.board_id, NEW.id, NEW.number, NEW.title, NULL, NULL, NULL, NULL);
   END`,
  `CREATE TEMP TRIGGER omega_card_deleted AFTER DELETE ON main.cards WHEN ${ours('OLD.board_id')} BEGIN
     ${INTO} VALUES (${AT}, omega_actor(), omega_by(), 'card', 'deleted', OLD.board_id, OLD.id, OLD.number, OLD.title, NULL, NULL, OLD.title, NULL);
   END`,
  `CREATE TEMP TRIGGER omega_card_column AFTER UPDATE OF column_id ON main.cards WHEN OLD.column_id IS NOT NEW.column_id AND ${ours('NEW.board_id')} BEGIN
     ${INTO} VALUES (${AT}, omega_actor(), omega_by(), 'card',
       CASE WHEN (SELECT is_done FROM main.columns WHERE id = NEW.column_id) = 1 AND COALESCE((SELECT is_done FROM main.columns WHERE id = OLD.column_id), 0) = 0 THEN 'done'
            WHEN (SELECT is_done FROM main.columns WHERE id = OLD.column_id) = 1 AND COALESCE((SELECT is_done FROM main.columns WHERE id = NEW.column_id), 0) = 0 THEN 'reopened'
            ELSE 'moved' END,
       NEW.board_id, NEW.id, NEW.number, NEW.title, NULL, 'column',
       (SELECT name FROM main.columns WHERE id = OLD.column_id), (SELECT name FROM main.columns WHERE id = NEW.column_id));
   END`,
  ...FIELDS.map(([column, field, value]) => `CREATE TEMP TRIGGER omega_card_${field} AFTER UPDATE OF ${column} ON main.cards
     WHEN OLD.${column} IS NOT NEW.${column} AND ${ours('NEW.board_id')} BEGIN
     ${INTO} VALUES (${AT}, omega_actor(), omega_by(), 'card', 'changed', NEW.board_id, NEW.id, NEW.number, NEW.title,
       ${field === 'assignee' ? 'NEW.assignee_id' : 'NULL'}, '${field}', ${value(`OLD.${column}`)}, ${value(`NEW.${column}`)});
   END`),
  // Comments, by whoever wrote them.
  `CREATE TEMP TRIGGER omega_comment_made AFTER INSERT ON main.comments BEGIN
     ${INTO} SELECT ${AT}, NEW.user_id, ${byOf('NEW.user_id')}, 'comment', 'made', c.board_id, c.id, c.number, c.title, NULL, NULL, NULL, substr(NEW.body, 1, 300)
     FROM main.cards c WHERE c.id = NEW.card_id AND ${ours('c.board_id')};
   END`,
  `CREATE TEMP TRIGGER omega_comment_changed AFTER UPDATE OF body ON main.comments WHEN OLD.body IS NOT NEW.body BEGIN
     ${INTO} SELECT ${AT}, NEW.user_id, ${byOf('NEW.user_id')}, 'comment', 'changed', c.board_id, c.id, c.number, c.title, NULL, NULL, substr(OLD.body, 1, 300), substr(NEW.body, 1, 300)
     FROM main.cards c WHERE c.id = NEW.card_id AND ${ours('c.board_id')};
   END`,
  `CREATE TEMP TRIGGER omega_comment_deleted AFTER DELETE ON main.comments BEGIN
     ${INTO} SELECT ${AT}, omega_actor(), omega_by(), 'comment', 'deleted', c.board_id, c.id, c.number, c.title, NULL, NULL, substr(OLD.body, 1, 300), NULL
     FROM main.cards c WHERE c.id = OLD.card_id AND ${ours('c.board_id')};
   END`,
  // Labels: those the AI gives are the AI's.
  ...(['added', 'removed'] as const).map((action) => {
    const row = action === 'added' ? 'NEW' : 'OLD';
    return `CREATE TEMP TRIGGER omega_label_${action} AFTER ${action === 'added' ? 'INSERT' : 'DELETE'} ON main.card_labels BEGIN
     ${INTO} SELECT ${AT}, CASE WHEN ${row}.by_ai = 1 THEN NULL ELSE omega_actor() END, CASE WHEN ${row}.by_ai = 1 THEN 'ai' ELSE omega_by() END,
       'label', '${action}', c.board_id, c.id, c.number, c.title, NULL, NULL, ${action === 'added' ? 'NULL' : 'l.name'}, ${action === 'added' ? 'l.name' : 'NULL'}
     FROM main.cards c, main.labels l WHERE c.id = ${row}.card_id AND l.id = ${row}.label_id AND ${ours('c.board_id')};
   END`;
  }),
  // Who is in a board by name, and as what.
  `CREATE TEMP TRIGGER omega_member_added AFTER INSERT ON main.board_members WHEN NEW.user_id IS NOT NULL AND ${ours('NEW.board_id')} BEGIN
     ${INTO} VALUES (${AT}, omega_actor(), omega_by(), 'member', 'added', NEW.board_id, NULL, NULL, NULL, NEW.user_id, 'role', NULL, NEW.role);
   END`,
  `CREATE TEMP TRIGGER omega_member_changed AFTER UPDATE OF role ON main.board_members WHEN NEW.user_id IS NOT NULL AND OLD.role IS NOT NEW.role AND ${ours('NEW.board_id')} BEGIN
     ${INTO} VALUES (${AT}, omega_actor(), omega_by(), 'member', 'changed', NEW.board_id, NULL, NULL, NULL, NEW.user_id, 'role', OLD.role, NEW.role);
   END`,
  `CREATE TEMP TRIGGER omega_member_removed AFTER DELETE ON main.board_members WHEN OLD.user_id IS NOT NULL AND ${ours('OLD.board_id')} BEGIN
     ${INTO} VALUES (${AT}, omega_actor(), omega_by(), 'member', 'removed', OLD.board_id, NULL, NULL, NULL, OLD.user_id, 'role', OLD.role, NULL);
   END`,
];

/** Puts the record on the connection: the functions that say who acts, and the triggers that write. */
export function installOmega(db: DatabaseSync) {
  db.function('omega_actor', { deterministic: false }, () => acting.getStore()?.userId ?? null);
  db.function('omega_by', { deterministic: false }, () => acting.getStore()?.by ?? 'system');
  db.function('omega_now', { deterministic: false }, () => new Date().toISOString());
  for (const t of TRIGGERS) db.exec(t);
}

type Reader = { all: <T>(sql: string, ...args: unknown[]) => T[]; get: <T>(sql: string, ...args: unknown[]) => T | undefined };

/** The number of the world now: of the last change, 0 before any. */
export const worldNow = (x: Pick<Reader, 'get'>) => x.get<{ n: number | null }>('SELECT MAX(id) AS n FROM world_events')?.n ?? 0;

/** Since when the world's changes are written down. */
export const worldSince = (x: Pick<Reader, 'get'>) => x.get<{ value: string }>("SELECT value FROM settings WHERE key = 'worldSince'")?.value ?? null;
