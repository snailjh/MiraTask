import type { Db } from './db.ts';

/** How long a deleted card waits in the trash of its board before it is gone. */
export const TRASH_DAYS = 30;

type Row = Record<string, unknown>;
type Link = { table: string; from: string; to: string };
/** What a card was, with all that hung on it, as the rows of each table: kept as JSON, with bytes as base64. */
export type Snapshot = Record<string, Row[]>;

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const encode = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? { $bytes: Buffer.from(v).toString('base64') } : v]));
const decode = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v && typeof v === 'object' && '$bytes' in v ? new Uint8Array(Buffer.from(String((v as { $bytes: string }).$bytes), 'base64')) : v]));

/**
 * The trash of deleted cards. A card that is deleted is taken out of the database as before, so that nothing else has
 * to look past it, but first all its rows are kept here: the card, its subtasks, and every row that would have gone with
 * them, found by the foreign keys that delete with a card. Put back, they come in again, in an order where each finds
 * what it points to; one whose id has been taken since gets a new one, and what pointed to it is changed to match.
 */
export class Trash {
  readonly #db: Db;
  /** Per table, the tables whose rows are deleted with its rows, and by which column. */
  readonly #children = new Map<string, Link[]>();
  /** Per table, the columns that point elsewhere. */
  readonly #links = new Map<string, Link[]>();
  readonly #columns = new Map<string, { name: string; notnull: boolean; pk: number }[]>();

  constructor(db: Db) {
    this.#db = db;
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => String(r.name));
    for (const table of tables) {
      this.#columns.set(table, db.prepare(`PRAGMA table_info(${quote(table)})`).all().map((c) => ({ name: String(c.name), notnull: !!c.notnull, pk: Number(c.pk) })));
      for (const fk of db.prepare(`PRAGMA foreign_key_list(${quote(table)})`).all()) {
        const link = { table: String(fk.table), from: String(fk.from), to: String(fk.to ?? 'id') };
        this.#links.set(table, [...(this.#links.get(table) ?? []), link]);
        if (String(fk.on_delete).toUpperCase() === 'CASCADE') this.#children.set(link.table, [...(this.#children.get(link.table) ?? []), { table, from: link.from, to: link.to }]);
      }
    }
  }

  /** The one column that names a row of the table, if it has one. */
  #key(table: string) {
    const pk = this.#columns.get(table)!.filter((c) => c.pk > 0);
    return pk.length === 1 ? pk[0].name : null;
  }

  /** The rows of the cards, and of all that would be deleted with them. */
  take(cardIds: number[]): Snapshot {
    const found = new Map<string, Map<string, Row>>();
    const add = (table: string, column: string, values: unknown[]) => {
      if (!values.length) return;
      const key = this.#key(table);
      const kept = found.get(table) ?? new Map<string, Row>();
      found.set(table, kept);
      const fresh: Row[] = [];
      for (const row of this.#db.prepare(`SELECT * FROM ${quote(table)} WHERE ${quote(column)} IN (${values.map(() => '?').join()})`).all(...(values as never[]))) {
        const id = key ? String(row[key]) : JSON.stringify(row, (_, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v));
        if (kept.has(id)) continue;
        kept.set(id, row as Row);
        fresh.push(row as Row);
      }
      for (const child of this.#children.get(table) ?? []) add(child.table, child.from, [...new Set(fresh.map((r) => r[child.to]).filter((v) => v !== null && v !== undefined))]);
    };
    add('cards', 'id', cardIds);
    return Object.fromEntries([...found].filter(([, rows]) => rows.size).map(([table, rows]) => [table, [...rows.values()].map(encode)]));
  }

  /** Puts the rows back. Returns the id the first card has now. */
  putBack(snapshot: Snapshot, firstCardId: number): number {
    const db = this.#db;
    const tables = Object.keys(snapshot);
    // Each table after those it points to, of these.
    const order: string[] = [];
    const placed = new Set<string>();
    while (order.length < tables.length) {
      const next = tables.find((t) => !placed.has(t) && (this.#links.get(t) ?? []).every((l) => l.table === t || placed.has(l.table) || !tables.includes(l.table)));
      const table = next ?? tables.find((t) => !placed.has(t))!; // a ring, which the schema does not have
      order.push(table);
      placed.add(table);
    }
    const ids = new Map<string, Map<unknown, unknown>>();
    const exists = (table: string, column: string, value: unknown) => !!db.prepare(`SELECT 1 FROM ${quote(table)} WHERE ${quote(column)} = ? LIMIT 1`).get(value as never);
    for (const table of order) {
      let rows = snapshot[table].map(decode);
      // A card before its subtasks.
      if (table === 'cards') rows = [...rows.filter((r) => r.parent_id === null), ...rows.filter((r) => r.parent_id !== null)];
      const key = this.#key(table);
      const columns = this.#columns.get(table)!;
      for (const was of rows) {
        const row = { ...was };
        let isLeftOut = false;
        for (const link of this.#links.get(table) ?? []) {
          const value = row[link.from];
          if (value === null || value === undefined) continue;
          const now = ids.get(link.table)?.get(value);
          if (now !== undefined) {
            row[link.from] = now;
            continue;
          }
          if (exists(link.table, link.to, value)) continue;
          // What it pointed to is gone since: a card goes to the first column of its board, and the rest lets go of it.
          const first = table === 'cards' && link.from === 'column_id' && db.prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position LIMIT 1').get(row.board_id as number);
          if (first) row.column_id = first.id;
          else if (!columns.find((c) => c.name === link.from)?.notnull) row[link.from] = null;
          else {
            isLeftOut = true;
            break;
          }
        }
        if (isLeftOut) continue;
        if (key && exists(table, key, row[key])) {
          if (typeof row[key] !== 'number') continue; // a name that is taken: that row is there already
          delete row[key];
        }
        const names = Object.keys(row);
        const made = db.prepare(`INSERT INTO ${quote(table)} (${names.map(quote).join()}) VALUES (${names.map(() => '?').join()})`).run(...(names.map((n) => row[n]) as never[]));
        if (key) {
          const map = ids.get(table) ?? new Map();
          ids.set(table, map);
          map.set(was[key], row[key] ?? Number(made.lastInsertRowid));
        }
      }
    }
    return Number(ids.get('cards')?.get(firstCardId) ?? firstCardId);
  }
}
