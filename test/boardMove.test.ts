import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { textMover } from '../server/boardMove.ts';
import { openDb } from '../server/db.ts';
import type { BoardDetail, BoardMovePlan } from '../shared/types.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-board-move-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const PASSPHRASE = 'manual-pass-1';

/** A server of its own, with files in its data folder, and browsers that remember their cookies. */
function server() {
  const dataDir = mkdtempSync(join(temp, 'data-'));
  const db = openDb(':memory:');
  const app = createApp(db, join(dataDir, 'files'), undefined, undefined, null, null);
  const client = () => {
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { 'x-mira': '1', cookie, ...(body instanceof Uint8Array ? {} : { 'content-type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') ?? '';
      return { status: res.status, data: (type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer())) as any };
    };
    return call;
  };
  const join_ = async (by: ReturnType<typeof client>, who: { name: string; email: string; password: string }, role?: string) => {
    const call = client();
    const { token } = (await by('POST', '/invites', role ? { role } : undefined)).data;
    assert.equal((await call('POST', `/invites/${token}`, who)).status, 200);
    return { call, id: (await call('GET', '/me')).data.user.id as number };
  };
  return { db, app, client, join: join_, dataDir };
}

const doc = (...content: object[]) => ({ type: 'doc', content });
const para = (text: string, href?: string) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(href && { marks: [{ type: 'link', attrs: { href } }] }) }] });

test('a board goes to another server with its pages, people, files and links, and moved again changes the board it became', async () => {
  // Where the manual is written.
  const a = server();
  const author = a.client();
  await author('POST', '/setup', { name: '작성자', email: 'writer@example.com', password: 'password-1' });
  const helper = await a.join(author, { name: '도우미', email: 'helper@example.com', password: 'password-2' });
  const outsider = await a.join(author, { name: '외부', email: 'outsider@example.com', password: 'password-3' });
  const boardId = (await author('POST', '/boards', { name: '사용법', kind: 'docs', isPublic: true })).data.id as number;
  const column = ((await author('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
  const start = (await author('POST', `/boards/${boardId}/cards`, { columnId: column, title: '시작하기' })).data as { id: number; number: number };
  const cards = (await author('POST', `/boards/${boardId}/cards`, { columnId: column, title: '카드 옮기기', pageParentId: start.id })).data as { id: number; number: number };
  const upload = await a.app.request(`/api/cards/${start.id}/files?name=shot.png`, {
    method: 'POST', headers: { 'x-mira': '1', cookie: await cookieOf(a.app, 'writer@example.com', 'password-1'), 'content-type': 'image/png' }, body: 'picture',
  });
  const fileId = ((await upload.json()) as { id: string }).id;
  await author('PATCH', `/cards/${start.id}`, {
    description: doc(
      para('다음 페이지', `/b/${boardId}/${cards.number}`),
      para('주소로', `http://localhost/b/${boardId}`),
      para('다른 보드', `/b/${boardId + 100}/1`),
      { type: 'image', attrs: { src: `/api/files/${fileId}` } },
    ),
  });
  await helper.call('POST', `/cards/${cards.id}/comments`, { body: '그림을 더 넣을까요?' });

  // Only its owners who are admins make the file.
  assert.equal((await helper.call('POST', `/boards/${boardId}/move-out`, { passphrase: PASSPHRASE })).status, 403);
  await author('PUT', `/boards/${boardId}/members/users/${outsider.id}`, { role: 'owner' });
  assert.equal((await outsider.call('POST', `/boards/${boardId}/move-out`, { passphrase: PASSPHRASE })).status, 403, 'an owner who is no admin');
  const personal = (await author('GET', '/boards')).data.find((b: { isPersonal: boolean }) => b.isPersonal).id;
  assert.equal((await author('POST', `/boards/${personal}/move-out`, { passphrase: PASSPHRASE })).status, 400, 'nor one\'s own board');
  assert.equal((await author('POST', `/boards/${boardId}/move-out`, { passphrase: 'short' })).status, 400);

  const fileOf = async () => {
    const made = await author('POST', `/boards/${boardId}/move-out`, { passphrase: PASSPHRASE });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    assert.equal(made.data.cards, (await author('GET', `/boards/${boardId}`)).data.cards.length);
    assert.equal((await helper.call('GET', `/board-move/out/${made.data.token}`)).status, 404, 'for who made it only');
    const download = await author('GET', `/board-move/out/${made.data.token}`);
    assert.equal(download.status, 200);
    return download.data as Uint8Array;
  };
  const first = await fileOf();

  // Where it goes: someone of the same address is there, the one who wrote it is not.
  const b = server();
  const admin = b.client();
  await admin('POST', '/setup', { name: '운영자', email: 'admin@example.org', password: 'password-1' });
  const there = await b.join(admin, { name: '도우미(운영)', email: 'HELPER@example.com', password: 'password-2' });
  const sub = await b.join(admin, { name: '부관리자', email: 'sub@example.org', password: 'password-3' }, 'admin');

  assert.equal((await there.call('POST', '/board-move/in', first, { 'x-mira-passphrase': PASSPHRASE })).status, 403, 'admins take boards in');
  const wrong = await admin('POST', '/board-move/in', first, { 'x-mira-passphrase': 'not-the-one' });
  assert.equal(wrong.status, 400);
  assert.match(wrong.data.error, /암호가 맞지 않거나/);
  const cut = await admin('POST', '/board-move/in', first.subarray(0, first.length - 10), { 'x-mira-passphrase': PASSPHRASE });
  assert.equal(cut.status, 400);

  const plan = (await admin('POST', '/board-move/in', first, { 'x-mira-passphrase': encodeURIComponent(PASSPHRASE) })).data as BoardMovePlan;
  assert.deepEqual([plan.name, plan.kind, plan.cards, plan.comments, plan.files, plan.existing], ['사용법', 'docs', 2, 1, 1, null]);
  const byEmail = Object.fromEntries(plan.people.map((p) => [p.email, p.match]));
  assert.deepEqual(byEmail, { 'writer@example.com': null, 'helper@example.com': there.id });
  const writer = plan.people.find((p) => p.email === 'writer@example.com')!;
  const put = await admin('POST', `/board-move/in/${plan.token}`, { people: { [writer.id]: sub.id }, replace: false });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  const moved = put.data.boardId as number;
  assert.notEqual(moved, undefined);
  assert.equal((await admin('POST', `/board-move/in/${plan.token}`, { people: {}, replace: false })).status, 404, 'put in once');
  assert.ok(readdirSync(join(b.dataDir, 'board-move', 'in')).length === 0, 'nothing left of what was taken in');

  const detail = (await admin('GET', `/boards/${moved}`)).data as BoardDetail;
  assert.deepEqual(detail.cards.map((c) => c.title).sort(), ['시작하기', '카드 옮기기']);
  const [newStart, newCards] = ['시작하기', '카드 옮기기'].map((t) => detail.cards.find((c) => c.title === t)!);
  assert.equal(newCards.number, cards.number, 'numbers stay, and so do links by them');
  const page = (await admin('GET', `/cards/${newStart.id}`)).data;
  const text = JSON.stringify(page.description);
  assert.ok(text.includes(`"/b/${moved}/${cards.number}"`), 'a link to a page of it leads to the board it became');
  assert.ok(text.includes(`"/b/${moved}"`), 'also by the address of the server it came from');
  assert.ok(text.includes(`"/b/${boardId + 100}/1"`), 'not one to another board');
  assert.ok(text.includes(`/api/files/${fileId}`), 'a picture keeps its file');
  assert.equal(new TextDecoder().decode((await admin('GET', `/files/${fileId}`)).data), 'picture');
  assert.equal(newStart.createdBy, sub.id, 'who is not here becomes whom the admin chose');
  const child = (await admin('GET', `/cards/${newCards.id}`)).data;
  assert.equal(newCards.pageParentId, newStart.id, 'a page stays under its page');
  assert.deepEqual(child.comments.map((m: { userId: number; body: string }) => [m.userId, m.body]), [[there.id, '그림을 더 넣을까요?']]);

  // Here, it is shared its own way; there, the manual is written on.
  await admin('PUT', `/boards/${moved}/public`, { isPublic: false });
  await admin('PUT', `/boards/${moved}/members/users/${there.id}`, { role: 'viewer' });
  await author('PATCH', `/cards/${cards.id}`, { title: '카드 끌어 옮기기' });
  await author('POST', `/boards/${boardId}/cards`, { columnId: column, title: '보드 이사' });
  const second = await fileOf();

  const again = (await admin('POST', '/board-move/in', second, { 'x-mira-passphrase': PASSPHRASE })).data as BoardMovePlan;
  assert.deepEqual(again.existing, { id: moved, name: '사용법', canReplace: true });
  const subPlan = (await sub.call('POST', '/board-move/in', second, { 'x-mira-passphrase': PASSPHRASE })).data as BoardMovePlan;
  assert.equal(subPlan.existing!.canReplace, false, 'an admin who does not run that board');
  assert.equal((await sub.call('POST', `/board-move/in/${subPlan.token}`, { people: {}, replace: true })).status, 403);
  const replaced = await admin('POST', `/board-move/in/${again.token}`, { people: { [writer.id]: sub.id }, replace: true });
  assert.deepEqual(replaced.data, { boardId: moved, isReplaced: true, cards: 3 });
  const now = (await admin('GET', `/boards/${moved}`)).data as BoardDetail;
  assert.deepEqual(now.cards.map((c) => c.title).sort(), ['보드 이사', '시작하기', '카드 끌어 옮기기']);
  assert.equal(now.board.isPublic, false, 'who may see it stays as it was here');
  assert.equal(now.members.people.find((m) => m.userId === there.id)?.role, 'viewer');
  assert.equal(new TextDecoder().decode((await admin('GET', `/files/${fileId}`)).data), 'picture', 'the file is still there');
  assert.equal(((await admin('GET', '/boards')).data as { name: string }[]).filter((x) => x.name === '사용법').length, 1, 'no second board');
  assert.ok(((await admin('GET', '/audit')).data as { action: string }[]).some((e) => e.action === 'board-move-in'));

  // A board file is not a server's, nor the other way around.
  const notBoard = await admin('POST', '/board-move/in', new TextEncoder().encode('MIRA-MOVE\nnothing'), { 'x-mira-passphrase': PASSPHRASE });
  assert.equal(notBoard.status, 400);
  assert.ok(existsSync(join(b.dataDir, 'board-move')));
});

async function cookieOf(app: ReturnType<typeof createApp>, email: string, password: string) {
  const res = await app.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return res.headers.get('set-cookie')!.split(';')[0];
}

test('links to the board where it was lead to the board it became; others, and files, as they say', () => {
  const move = textMover(5, 42, ['https://task.example.com', 'http://localhost:3000/'], new Map([['aaa', 'aaa'], ['bbb', 'ccc']]));
  assert.equal(move('"/b/5/12"'), '"/b/42/12"');
  assert.equal(move('see /b/5 and (/b/5/3)'), 'see /b/42 and (/b/42/3)');
  assert.equal(move('"https://task.example.com/b/5/7"'), '"/b/42/7"');
  assert.equal(move('"http://localhost:3000/b/5"'), '"/b/42"');
  assert.equal(move('"/b/55/1" "/b/5x" "/a/b/5/1" "https://other.example.com/b/5/1"'), '"/b/55/1" "/b/5x" "/a/b/5/1" "https://other.example.com/b/5/1"');
  assert.equal(move('"/api/files/aaa" "/api/files/bbb" {"file":"bbb"}'), '"/api/files/aaa" "/api/files/ccc" {"file":"ccc"}');
  assert.equal(move(null), null);
});

test('a board of tasks comes with its columns, labels, subtasks and who does them; links to other boards stay behind', async () => {
  const a = server();
  const me = a.client();
  await me('POST', '/setup', { name: '팀장', email: 'lead@example.com', password: 'password-1' });
  const doer = await a.join(me, { name: '담당', email: 'doer@example.com', password: 'password-2' });
  const boardId = (await me('POST', '/boards', { name: '출시', isPublic: true })).data.id as number;
  const other = (await me('POST', '/boards', { name: '다른 일', isPublic: true })).data.id as number;
  const [todo, doing] = ((await me('GET', `/boards/${boardId}`)).data as BoardDetail).columns;
  const label = (await me('POST', `/boards/${boardId}/labels`, { name: '급함', color: 'red' })).data.id as number;
  const add = async (board: number, columnId: number, title: string, more: object = {}) =>
    (await me('POST', `/boards/${board}/cards`, { columnId, title, ...more })).data as { id: number; number: number };
  const main = await add(boardId, doing.id, '배포');
  await me('PATCH', `/cards/${main.id}`, { assigneeId: doer.id, labelIds: [label], dueDate: '2027-01-15' });
  const step = await add(boardId, doing.id, '태그 서명', { parentId: main.id });
  const first = await add(boardId, todo.id, '변경 기록');
  const elsewhere = await add(other, ((await me('GET', `/boards/${other}`)).data as BoardDetail).columns[0].id, '다른 보드의 일');
  a.db.prepare('INSERT INTO card_links (card_id, after_id) VALUES (?, ?)').run(main.id, first.id);
  a.db.prepare('INSERT INTO card_links (card_id, after_id) VALUES (?, ?)').run(main.id, elsewhere.id);

  const made = (await me('POST', `/boards/${boardId}/move-out`, { passphrase: PASSPHRASE })).data;
  assert.deepEqual([made.cards, made.linksLeft], [3, 1]);
  const file = (await me('GET', `/board-move/out/${made.token}`)).data as Uint8Array;

  const b = server();
  const admin = b.client();
  await admin('POST', '/setup', { name: '운영자', email: 'ops@example.org', password: 'password-1' });
  const doerThere = await b.join(admin, { name: '담당자', email: 'doer@example.com', password: 'password-2' });
  const plan = (await admin('POST', '/board-move/in', file, { 'x-mira-passphrase': PASSPHRASE })).data as BoardMovePlan;
  assert.equal(plan.linksLeft, 1);
  const put = (await admin('POST', `/board-move/in/${plan.token}`, { people: {}, replace: false })).data;
  const detail = (await admin('GET', `/boards/${put.boardId}`)).data as BoardDetail;
  assert.deepEqual(detail.columns.map((c) => c.name), ['할 일', '진행 중', '완료']);
  assert.deepEqual(detail.labels.map((l) => [l.name, l.color]), [['급함', 'red']]);
  const byTitle = (t: string) => detail.cards.find((c) => c.title === t)!;
  const there = byTitle('배포');
  assert.deepEqual([there.assigneeId, there.labelIds, there.dueDate, there.number], [doerThere.id, [detail.labels[0].id], '2027-01-15', main.number]);
  assert.equal(detail.columns.find((c) => c.id === there.columnId)!.name, '진행 중');
  assert.equal(byTitle('태그 서명').parentId, there.id);
  assert.equal(byTitle('태그 서명').number, step.number);
  assert.deepEqual(there.after, [byTitle('변경 기록').id], 'the link within it comes, the one to another board does not');
  assert.equal(detail.board.isPublic, true, 'a new board is shared as it was');
  assert.ok(detail.members.people.some((m) => m.role === 'owner' && m.userId === (detail.board.createdBy)), 'its owner is who put it in');
  const nextCard = (await admin('POST', `/boards/${put.boardId}/cards`, { columnId: detail.columns[0].id, title: '새 일' })).data as { number: number };
  assert.ok(nextCard.number > Math.max(main.number, step.number, first.number), 'numbers go on after those that came');
});
