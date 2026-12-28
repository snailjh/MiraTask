import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openDb } from '../server/db.ts';

/** The fields each interface in server/rows.ts lists, by table, as the Tables map links them. */
function written(): Map<string, string[]> {
  const source = readFileSync(new URL('../server/rows.ts', import.meta.url), 'utf8');
  const fields = new Map<string, string[]>();
  for (const [, name, body] of source.matchAll(/export interface (\w+) \{\n([^}]*)\}/g)) {
    fields.set(name, [...body.matchAll(/^\s+(\w+)\??: (.+);$/gm)].map(([, field, type]) => `${field}: ${type}`));
  }
  const tables = new Map<string, string[]>();
  for (const [table, type] of fields.get('Tables')!.map((f) => f.split(': '))) tables.set(table, fields.get(type)!);
  return tables;
}

test('row types match the tables after every migration', () => {
  const db = openDb(':memory:');
  const kind = (t: string) => (t === 'INTEGER' ? 'number' : t === 'BLOB' ? 'Uint8Array' : 'string');
  for (const [table, fields] of written()) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; notnull: number; pk: number }[];
    assert.ok(columns.length, `${table} is not a table`);
    assert.deepEqual(
      fields,
      columns.map((c) => `${c.name}: ${kind(c.type)}${c.notnull || c.pk ? '' : ' | null'}`),
      table,
    );
  }
});
