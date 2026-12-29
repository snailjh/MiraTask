import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { removeTemp } from './temp.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

process.env.HELP_GREETING = 'off';
process.env.AI_SETUP_CHECK = 'off';
const temp = mkdtempSync(join(tmpdir(), 'mira-pages-'));
after(() => removeTemp(temp));

function server() {
  const app = createApp(openDb(':memory:'), mkdtempSync(join(temp, 'files-')), undefined, undefined, null, null);
  return () => {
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
}


test('a board of documents keeps its pages in a tree that anyone on it writes, and loses none of them', async () => {
  const client = server();
  const boss = client();
  await boss('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const { token } = (await boss('POST', '/invites', {})).data;
  const mate = client();
  await mate('POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });

  assert.equal((await boss('POST', '/boards', { name: '위키', kind: 'wiki', isPublic: true })).status, 400);
  const { id: boardId } = (await boss('POST', '/boards', { name: '위키', kind: 'docs', isPublic: true })).data;
  const board = async () => (await boss('GET', `/boards/${boardId}`)).data;
  const start = await board();
  assert.equal(start.board.kind, 'docs');
  assert.deepEqual(start.columns.map((c: any) => c.name), ['문서'], 'one column, which nobody sees');
  assert.equal((await boss('GET', '/boards')).data.find((b: any) => b.id === boardId).kind, 'docs');
  const columnId = start.columns[0].id;
  const page = async (who: typeof boss, title: string, pageParentId: number | null = null) =>
    (await who('POST', `/boards/${boardId}/cards`, { columnId, title, pageParentId })).data as { id: number; number: number };

  const guide = await page(boss, '운영 가이드');
  const install = await page(boss, '설치', guide.id);
  const backup = await page(mate, '백업', guide.id);
  const faq = await page(mate, 'FAQ');
  const tree = async () => Object.fromEntries((await board()).cards.map((c: any) => [c.title, [c.pageParentId, c.pagePosition, c.assigneeId]]));
  assert.deepEqual(await tree(), { '운영 가이드': [null, 0, null], 설치: [guide.id, 0, null], 백업: [guide.id, 1, null], FAQ: [null, 1, null] }, 'nobody is given a page');
  assert.equal((await boss('POST', `/boards/${boardId}/cards`, { columnId, title: '하위', parentId: guide.id })).status, 400, 'no subtasks');
  assert.equal((await boss('POST', `/boards/${boardId}/cards`, { columnId, title: '어디', pageParentId: 99999 })).status, 400);

  // Anyone on the board writes any page; only who made it, or who runs the board, deletes it.
  assert.equal((await mate('PATCH', `/cards/${install.id}`, { title: '설치와 설정' })).status, 200);
  assert.equal((await mate('PATCH', `/cards/${install.id}`, { assigneeId: 1 })).status, 400);
  assert.equal((await mate('DELETE', `/cards/${install.id}`)).status, 403);

  // Moved within the tree, and never under itself.
  assert.equal((await boss('POST', `/cards/${guide.id}/page`, { parentId: install.id })).data.error, '페이지를 그 아래의 페이지로 옮길 수 없습니다.');
  assert.equal((await boss('POST', `/cards/${guide.id}/page`, { parentId: guide.id })).status, 400);
  assert.equal((await mate('POST', `/cards/${backup.id}/page`, { parentId: guide.id, beforeId: install.id })).status, 200);
  assert.equal((await mate('POST', `/cards/${faq.id}/page`, { parentId: backup.id })).status, 200);
  assert.deepEqual(await tree(), { '운영 가이드': [null, 0, null], '설치와 설정': [guide.id, 1, null], 백업: [guide.id, 0, null], FAQ: [backup.id, 0, null] });

  // What links to a page, by its address in the body of another.
  const link = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '백업은', marks: [{ type: 'link', attrs: { href: `/b/${boardId}/${backup.number}` } }] }] }] };
  await mate('PATCH', `/cards/${install.id}`, { description: link });
  assert.deepEqual((await boss('GET', `/cards/${backup.id}/backlinks`)).data.map((l: any) => [l.title, l.isPage]), [['설치와 설정', true]]);
  assert.deepEqual((await boss('GET', `/cards/${install.id}/backlinks`)).data, []);

  // Deleting a page puts the pages under it in its place.
  assert.equal((await mate('DELETE', `/cards/${backup.id}`)).status, 200, 'who made it');
  assert.deepEqual(await tree(), { '운영 가이드': [null, 0, null], '설치와 설정': [guide.id, 1, null], FAQ: [guide.id, 0, null] });
  await boss('POST', '/boards/' + boardId + '/cards', { columnId, title: '부록' });
  assert.equal((await boss('DELETE', `/cards/${guide.id}`)).status, 200);
  assert.deepEqual(await tree(), { FAQ: [null, 0, null], '설치와 설정': [null, 1, null], 부록: [null, 2, null] });

  // To a board of tasks it goes as a card, and what was under it stays.
  const { id: tasks } = (await boss('POST', '/boards', { name: '작업', isPublic: true })).data;
  await boss('POST', `/cards/${faq.id}/page`, { parentId: install.id });
  assert.equal((await boss('POST', `/cards/${install.id}/board`, { boardId: tasks })).status, 200);
  assert.deepEqual(await tree(), { FAQ: [null, 0, null], 부록: [null, 1, null] });
  const moved = (await boss('GET', `/boards/${tasks}`)).data.cards[0];
  assert.deepEqual([moved.title, moved.pageParentId], ['설치와 설정', undefined], 'a card of tasks is in no tree');
  assert.equal((await boss('POST', `/boards/${tasks}/cards`, { columnId: (await boss('GET', `/boards/${tasks}`)).data.columns[0].id, title: '하위 페이지', pageParentId: moved.id })).status, 400);
  assert.equal((await boss('POST', `/cards/${moved.id}/page`, { parentId: null })).status, 400, 'a card of tasks is in no tree');

  // A card with subtasks, taken to a board of documents, is a page with the pages under it.
  const taskColumn = (await boss('GET', `/boards/${tasks}`)).data.columns[0].id;
  const release = (await boss('POST', `/boards/${tasks}/cards`, { columnId: taskColumn, title: '릴리스' })).data;
  await boss('POST', `/boards/${tasks}/cards`, { columnId: taskColumn, title: '노트 쓰기', parentId: release.id, assigneeId: 2 });
  assert.equal((await boss('POST', `/cards/${release.id}/board`, { boardId })).status, 200);
  assert.deepEqual(await tree(), { FAQ: [null, 0, null], 부록: [null, 1, null], 릴리스: [null, 2, null], '노트 쓰기': [release.id, 0, null] });
  assert.deepEqual((await board()).cards.map((c: any) => c.parentId), [null, null, null, null]);

  // Pages are not work: not on 내 작업.
  const own = (await mate('GET', '/boards')).data.find((b: any) => b.isPersonal);
  assert.deepEqual((await mate('GET', `/boards/${own.id}`)).data.cards.map((c: any) => c.title), []);
});

test('pages of Confluence come in under the pages they were under, also when those come later, with links that lead here', async () => {
  const client = server();
  const boss = client();
  await boss('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const source = 'https://wiki.example.com/confluence';
  const start = { source, project: 'DEV', name: '개발', kind: 'docs' };
  const page = (key: string, parent: string | null, href?: string) => ({
    key, title: `페이지 ${key}`, parent, position: 0, author: null, createdAt: '2026-03-02T09:00:00.000+09:00', updatedAt: null, comments: [],
    description: href ? { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '링크', marks: [{ type: 'link', attrs: { href } }] }] }] } : null,
  });
  const first = (await boss('POST', '/imports/jira', start)).data;
  // A trial of the child alone, which links to its parent: at the top, and the link to Confluence.
  assert.equal((await boss('POST', `/imports/${first.id}/pages`, { pages: [page('2', '1', '/confluence-page/1')] })).status, 200);
  await boss('POST', `/imports/${first.id}/finish`);
  const cards = async () => Object.fromEntries((await boss('GET', `/boards/${first.boardId}`)).data.cards.map((c: any) => [c.title, c]));
  let c = await cards();
  assert.equal(c['페이지 2'].pageParentId, null);
  const body = async (id: number) => (await boss('GET', `/cards/${id}`)).data.description.content[0].content[0].marks[0].attrs.href;
  assert.equal(await body(c['페이지 2'].id), `${source}/pages/viewpage.action?pageId=1`);

  const again = (await boss('POST', '/imports/jira', start)).data;
  assert.deepEqual([again.id, again.isResumed, again.issues], [first.id, true, ['2']]);
  await boss('POST', `/imports/${again.id}/pages`, { pages: [page('1', null), { ...page('2', '1'), description: null }] });
  await boss('POST', `/imports/${again.id}/finish`);
  c = await cards();
  assert.equal(c['페이지 2'].pageParentId, c['페이지 1'].id, 'under its parent now');
  assert.equal(await body(c['페이지 2'].id), `/b/${first.boardId}/${c['페이지 1'].number}`, 'and the link leads to it here');
  // Pages only go into a board of documents.
  const tasks = (await boss('POST', '/imports/jira', { source, project: 'OTHER', name: '작업' })).data;
  assert.equal((await boss('POST', `/imports/${tasks.id}/pages`, { pages: [page('9', null)] })).status, 400);
});
