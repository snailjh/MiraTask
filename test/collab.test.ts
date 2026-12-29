import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { removeTemp } from './temp.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import * as Y from 'yjs';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

process.env.HELP_GREETING = 'off';
process.env.AI_SETUP_CHECK = 'off';
const temp = mkdtempSync(join(tmpdir(), 'mira-collab-'));
after(() => removeTemp(temp));

function server() {
  const db = openDb(':memory:');
  const app = createApp(db, mkdtempSync(join(temp, 'files-')), undefined, undefined, null, null);
  const client = () => {
    const cookies = new Map<string, string>();
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { 'x-mira': '1', 'content-type': 'application/json', cookie: [...cookies].map((x) => x.join('=')).join('; ') },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const set of res.headers.getSetCookie()) {
        const [name, value] = set.split(';')[0].split('=');
        if (value) cookies.set(name, value);
      }
      return { status: res.status, data: (await res.json()) as any };
    };
  };
  return { db, client };
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));
/** A page as an open editor has it: Yjs, whose changes go out as they are made. */
function editor(state?: string) {
  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, bytes(state));
  const sent: string[] = [];
  doc.on('update', (update: Uint8Array, origin: unknown) => origin !== 'remote' && sent.push(base64(update)));
  return { doc, sent, text: () => doc.getText('body').toString(), take: (update: string) => Y.applyUpdate(doc, bytes(update), 'remote') };
}

test('a page of a board of documents is written by many at once, and keeps what each of them wrote', async () => {
  const { db, client } = server();
  const boss = client();
  await boss('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const join = async (name: string, email: string) => {
    const { token } = (await boss('POST', '/invites', {})).data;
    const who = client();
    const id = (await who('POST', `/invites/${token}`, { name, email, password: 'password-2' })).data.user?.id
      ?? (await who('GET', '/me')).data.user.id;
    return { who, id: id as number };
  };
  const mate = await join('팀원', 'member@example.com');
  const look = await join('검수', 'look@example.com');
  const boardId = (await boss('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: false })).data.id as number;
  await boss('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'member' });
  await boss('PUT', `/boards/${boardId}/members/users/${look.id}`, { role: 'viewer' });
  const columnId = (await boss('GET', `/boards/${boardId}`)).data.columns[0].id;
  const pageId = (await boss('POST', `/boards/${boardId}/cards`, { columnId, title: '설치 안내' })).data.id as number;
  const path = `/cards/${pageId}/collab`;

  // Nobody has opened it so: the first puts its body in, and who comes at the same time is told what that was.
  assert.deepEqual((await mate.who('GET', path)).data, { state: null, session: null });
  const first = editor();
  first.doc.getText('body').insert(0, '설치 순서');
  const second = editor();
  second.doc.getText('body').insert(0, '다른 시작');
  const seed = (e: ReturnType<typeof editor>) => base64(Y.encodeStateAsUpdate(e.doc));
  assert.equal((await boss('POST', `${path}/seed`, { update: seed(first) })).data.seeded, true);
  const late = (await mate.who('POST', `${path}/seed`, { update: seed(second) })).data;
  assert.equal(late.seeded, false, 'the body is never in twice');
  const a = editor(late.state);
  const b = editor((await mate.who('GET', path)).data.state);
  assert.deepEqual([a.text(), b.text()], ['설치 순서', '설치 순서']);

  // Two write at once, and each change goes to the other: both end up with all of it.
  a.doc.getText('body').insert(0, '1. ');
  b.doc.getText('body').insert(b.text().length, ' (맥)');
  for (const update of a.sent) assert.equal((await boss('POST', path, { update, client: 'a' })).status, 200);
  for (const update of b.sent) assert.equal((await mate.who('POST', path, { update, client: 'b' })).status, 200);
  b.sent.forEach(a.take);
  a.sent.forEach(b.take);
  assert.equal(a.text(), b.text());
  assert.equal(a.text(), '1. 설치 순서 (맥)');
  const fresh = editor((await look.who('GET', path)).data.state);
  assert.equal(fresh.text(), '1. 설치 순서 (맥)', 'who opens it later reads the same');

  // 보기 전용 reads it and is on it, but writes nothing.
  assert.equal((await look.who('POST', path, { update: a.sent[0], client: 'c' })).status, 403);
  assert.equal((await look.who('POST', `${path}/presence`, { state: 'AQ==', client: 'c' })).status, 200);
  // What is not a change of Yjs is turned away.
  assert.equal((await boss('POST', path, { update: base64(new Uint8Array([255, 1, 2])), client: 'a' })).status, 400);

  // Many changes are put together into one, which reads the same.
  for (let i = 0; i < 210; i++) {
    a.sent.length = 0;
    a.doc.getText('body').insert(a.text().length, '.');
    await boss('POST', path, { update: a.sent[0], client: 'a' });
  }
  assert.ok((db.prepare('SELECT COUNT(*) AS n FROM card_yupdates WHERE card_id = ?').get(pageId) as { n: number }).n < 200);
  assert.equal(editor((await boss('GET', path)).data.state).text(), a.text());

  // Its body saved as it goes on keeps the shared state; written another way, the page starts again from that body.
  const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '설치 순서' }] }] };
  const { session } = (await boss('GET', path)).data;
  assert.equal((await boss('PATCH', `/cards/${pageId}`, { description: body, collab: session })).status, 200);
  assert.notEqual((await boss('GET', path)).data.state, null);
  assert.equal((await boss('PATCH', `/cards/${pageId}`, { description: body, collab: 'an-old-session' })).status, 409, 'from a session that is over');
  assert.equal((await boss('PATCH', `/cards/${pageId}`, { description: body })).status, 200);
  assert.deepEqual((await boss('GET', path)).data, { state: null, session: null });
  assert.equal((await boss('POST', path, { update: a.sent[0], client: 'a' })).status, 409, 'to be opened again');
  assert.equal((await boss('PATCH', `/cards/${pageId}`, { description: body, collab: session })).status, 409, 'a late save of the session let go of');

  // A card of a board of tasks is written by one at a time, as before.
  const tasks = (await boss('POST', '/boards', { name: '작업', isPublic: true })).data.id as number;
  const taskColumn = (await boss('GET', `/boards/${tasks}`)).data.columns[0].id;
  const card = (await boss('POST', `/boards/${tasks}/cards`, { columnId: taskColumn, title: '할 일' })).data.id as number;
  assert.equal((await boss('GET', `/cards/${card}/collab`)).status, 400);
});

test('what many write on a page at once is told and kept as by those who wrote it, not by whoever saved it', async () => {
  const { client } = server();
  const boss = client();
  await boss('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const join = async (name: string, email: string) => {
    const { token } = (await boss('POST', '/invites', {})).data;
    const who = client();
    await who('POST', `/invites/${token}`, { name, email, password: 'password-2' });
    return { who, id: (await who('GET', '/me')).data.user.id as number };
  };
  const mate = await join('팀원', 'member@example.com');
  const look = await join('검수', 'look@example.com');
  const me = (await boss('GET', '/me')).data.user.id as number;
  const boardId = (await boss('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: false })).data.id as number;
  await boss('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'member' });
  await boss('PUT', `/boards/${boardId}/members/users/${look.id}`, { role: 'viewer' });
  const columnId = (await boss('GET', `/boards/${boardId}`)).data.columns[0].id;
  const pageId = (await boss('POST', `/boards/${boardId}/cards`, { columnId, title: '설치 안내' })).data.id as number;
  const path = `/cards/${pageId}/collab`;

  // A page as the editor keeps it in Yjs: paragraphs of text.
  const page = (state?: string) => {
    const e = editor(state);
    const paragraph = () => e.doc.getXmlFragment('default').get(0) as Y.XmlElement;
    const line = () => paragraph().get(0) as Y.XmlText;
    return { ...e, line, write: (text: string) => line().insert(line().length, text) };
  };
  const seeded = page();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText('설치')]);
  seeded.doc.getXmlFragment('default').insert(0, [paragraph]);
  await boss('POST', `${path}/seed`, { update: base64(Y.encodeStateAsUpdate(seeded.doc)) });
  const { state, session } = (await boss('GET', path)).data;
  const a = page(state);
  const b = page(state);
  const send = async (from: ReturnType<typeof page>, who: typeof boss, to: ReturnType<typeof page>) => {
    for (const update of from.sent.splice(0)) {
      assert.equal((await who('POST', path, { update, client: String(from.doc.clientID) })).status, 200);
      to.take(update);
    }
  };
  a.write(' 안내');
  await send(a, boss, b);
  b.write(' @검수 확인 부탁');
  await send(b, mate.who, a);
  const body = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  assert.equal(a.line().toString(), '설치 안내 @검수 확인 부탁');

  // 관리자 saves the page, with what 팀원 wrote in it.
  assert.equal((await boss('PATCH', `/cards/${pageId}`, { description: body(a.line().toString()), collab: session })).status, 200);
  const notices = (await look.who('GET', '/notices')).data as { kind: string; actorId: number }[];
  assert.deepEqual(notices.map((n) => [n.kind, n.actorId]), [['body', mate.id]], 'the mention is by the one who wrote it');

  let versions = (await boss('GET', `/cards/${pageId}/versions`)).data as { userId: number; writers: number[] }[];
  assert.deepEqual(versions.map((v) => [v.userId, v.writers]), [[me, [mate.id]]], 'one version by both');
  // 팀원 goes on and saves too: it is the same version, written together.
  b.write('드립니다');
  await send(b, mate.who, a);
  assert.equal((await mate.who('PATCH', `/cards/${pageId}`, { description: body(b.line().toString()), collab: session })).status, 200);
  versions = (await boss('GET', `/cards/${pageId}/versions`)).data;
  assert.deepEqual(versions.map((v) => [v.userId, v.writers]), [[me, [mate.id]]]);

  // A change claiming the client of another is still by the one who sent it, and does not take that client over.
  assert.equal((await boss('POST', path, { update: base64(Y.encodeStateAsUpdate(b.doc)), client: 'x' })).status, 200);
  assert.equal((await look.who('GET', '/notices')).data[0].actorId, mate.id);
});
