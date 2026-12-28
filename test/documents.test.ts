import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { DatabaseSync } from 'node:sqlite';
import { migrate, retireDocumentBoards } from '../server/db.ts';
import { plainText } from '../shared/richText.ts';

test('retiring document boards restores task editing while retaining protected original downloads', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'mira-retired-documents-'));
 const db = new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys = ON');
 migrate(db); // RHWP boards stay allowed by the schema; the retirement step is run on them below.
 const app = createApp(db, join(dir, 'files'), { url: 'http://127.0.0.1:9/v1' });
 const actor = () => {
  let cookie = '';
  return async (method: string, path: string, data?: unknown) => {
   const res = await app.request('/api' + path, { method, headers: { cookie, 'x-mira': '1', 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
   if (res.headers.getSetCookie().length) cookie = res.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
   return res;
  };
 };
 const a = actor(), stranger = actor();
 const json = async (res: Response) => { assert.ok(res.ok, await res.clone().text()); return res.json() as any; };
 try {
  await a('POST', '/setup', { name: '관리자', email: 'a@example.com', password: 'password-1' });
  const invite = await json(await a('POST', '/invites'));
  await stranger('POST', '/invites/' + invite.token, { name: '외부 팀원', email: 'b@example.com', password: 'password-2' });
  assert.equal((await a('POST', '/boards', { name: '폐기된 종류', bodyEditor: 'rhwp', isPublic: true })).status, 400);
  const boardId = (await json(await a('POST', '/boards', { name: '기존 문서', isPublic: false }))).id;
  const detail = await json(await a('GET', `/boards/${boardId}`));
  const card = await json(await a('POST', `/boards/${boardId}/cards`, { columnId: detail.columns[0].id, title: '보존할 내용' }));
  // A saved RHWP document, as it was before the retirement migration ran.
  db.prepare("UPDATE boards SET body_editor = 'rhwp' WHERE id = ?").run(boardId);
  db.prepare("UPDATE cards SET description = '', body_text = ? WHERE id = ?").run('기존 본문\n두 번째 줄', card.id);
  const original = Buffer.from('original HWPX bytes retained exactly');
  const userId = (await json(await a('GET', '/me'))).user.id;
  const version = Number(db.prepare('INSERT INTO document_versions (card_id, user_id, saved_at, digest, bytes) VALUES (?, ?, ?, ?, ?)').run(card.id, userId, new Date().toISOString(), 'original-digest', original).lastInsertRowid);
  retireDocumentBoards(db);
  assert.equal(db.prepare('SELECT body_editor FROM boards WHERE id = ?').get(boardId)!.body_editor, 'rich-text');
  const restored = await json(await a('GET', `/cards/${card.id}`));
  assert.equal(plainText(restored.description), '기존 본문\n두 번째 줄');
  assert.equal(restored.archivedDocuments[0].id, version);
  assert.equal((await json(await a('GET', `/boards/${boardId}`))).board.bodyEditor, undefined);
  const path = `/cards/${card.id}/archived-documents/${version}`;
  const download = await a('GET', path);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.match(download.headers.get('content-disposition')!, /attachment/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), original);
  assert.equal((await stranger('GET', path)).status, 404);
  assert.equal((await a('GET', `/cards/${card.id + 999}/archived-documents/${version}`)).status, 404);
  assert.equal((await a('PUT', `/cards/${card.id}/document`, {})).status, 404);
  assert.equal((await a('POST', `/cards/${card.id}/document/versions/${version}/restore`, {})).status, 404);
  assert.equal((await a('PATCH', `/cards/${card.id}`, { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '일반 편집기로 수정' }] }] } })).status, 200);
  assert.equal(plainText((await json(await a('GET', `/cards/${card.id}`))).description), '일반 편집기로 수정');
  assert.deepEqual(Buffer.from(await (await a('GET', path)).arrayBuffer()), original);
 } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
