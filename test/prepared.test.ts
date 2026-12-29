import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { prepared } from '../server/core.ts';

test('a statement is compiled once and kept, for each database, up to a limit, and still answers after the schema changes', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (a INTEGER)');
  db.prepare('INSERT INTO t VALUES (1)').run();
  const sql = 'SELECT * FROM t';
  const first = prepared(db, sql);
  assert.equal(prepared(db, sql), first, 'the same one again');
  assert.deepEqual({ ...first.get() }, { a: 1 });

  const other = new DatabaseSync(':memory:');
  other.exec('CREATE TABLE t (a INTEGER)');
  assert.notEqual(prepared(other, sql), first, 'not one of another database');

  // A column added after it was compiled.
  db.exec('ALTER TABLE t ADD COLUMN b TEXT');
  assert.deepEqual({ ...prepared(db, sql).get() }, { a: 1, b: null });

  // Lists of any length make new ones: the oldest go, not one in use.
  const inUse = prepared(db, sql);
  const oldest = prepared(db, 'SELECT a FROM t WHERE a IN (?)');
  for (let n = 2; n <= 1200; n++) {
    prepared(db, `SELECT a FROM t WHERE a IN (${Array(n).fill('?').join()})`);
    if (n % 100 === 0) prepared(db, sql);
  }
  assert.equal(prepared(db, sql), inUse);
  assert.notEqual(prepared(db, 'SELECT a FROM t WHERE a IN (?)'), oldest, 'compiled anew');
  db.close();
  other.close();
});
