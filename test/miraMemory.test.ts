import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { HELP_READ_SYSTEM } from '../server/help.ts';
import { keepTalk, MEMORY_SYSTEM, memoryFacts } from '../server/miraMemory.ts';
import type { User } from '../shared/types.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-memory-'));
after(() => rmSync(temp, { recursive: true, force: true }));

test('미라의 기억 keeps what each one asks and is answered, theirs only, and tells it again with the world as it is now', async () => {
  // A model that reads what was said before as of the talks with Mira, the rest as of the board, and answers in kind.
  const reads: string[] = [];
  const told: string[] = [];
  const llm = createServer(async (req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'small', type: 'llm', state: 'loaded' }] }));
    let text = '';
    for await (const chunk of req) text += chunk;
    const request = JSON.parse(text || '{}');
    if (!request.messages) return res.writeHead(404).end('{}');
    const line = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
    const [{ content: system }, { content: asked }] = request.messages;
    const end = (content: string) => res.end(line({ content }) + line({}, 'stop') + 'data: [DONE]\n\n');
    if (system.startsWith(HELP_READ_SYSTEM)) {
      reads.push(asked);
      const now = asked.split('# 질문\n').at(-1);
      return end(JSON.stringify({ need: now, pages: [], world: /지난번|아까/.test(now) ? '나와 나눈 이야기' : '이 보드' }));
    }
    told.push(`${system.startsWith(MEMORY_SYSTEM) ? '기억' : '보드'}\n${asked}`);
    end(system.startsWith(MEMORY_SYSTEM) ? '지금은 팀원님이 맡았습니다.' : '#1 문 닫기는 담당자가 없습니다.');
  });
  await new Promise<void>((done) => llm.listen(0, '127.0.0.1', done));
  after(() => { llm.closeAllConnections(); llm.close(); });

  const dir = mkdtempSync(join(temp, 'manual-'));
  mkdirSync(join(dir, 'ko', '01-시작'), { recursive: true });
  writeFileSync(join(dir, 'ko', '01-시작', 'index.md'), '# 시작하기\n\n[보드](page:보드)를 봅니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '01-보드.md'), '# 보드 보기\n\n보드입니다.\n');
  const db = openDb(':memory:');
  const app = createApp(db, mkdtempSync(join(temp, 'files-')), { url: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1` } as never, undefined, null, null);
  app.manual.start(dir);
  const client = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') ?? '';
      return { status: res.status, data: type.includes('ndjson') ? await res.text() : type.includes('json') ? await res.json() : null } as { status: number; data: any };
    };
  };
  const admin = client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  // The manual is written once there is a 슈퍼관리자.
  for (let i = 0; i < 200 && !(db.prepare('SELECT COUNT(*) AS n FROM manual_pages').get() as { n: number }).n; i++) await new Promise((done) => setTimeout(done, 10));
  const member = client();
  await member('POST', `/invites/${(await admin('POST', '/invites')).data.token}`, { name: '팀원', email: 'member@example.com', password: 'password-1' });
  const ids = Object.fromEntries((db.prepare('SELECT id, name FROM users').all() as { id: number; name: string }[]).map((u) => [u.name, u.id]));
  const board = (await admin('POST', '/boards', { name: '웹', isPublic: true })).data.id;
  const [todo] = (await admin('GET', `/boards/${board}`)).data.columns;
  const card = (await admin('POST', `/boards/${board}/cards`, { columnId: todo.id, title: '문 닫기', assigneeId: null })).data.id;
  await admin('PATCH', `/cards/${card}`, { assigneeId: null });
  // Made an hour ago, so that what is changed now is not taken for part of making it.
  db.prepare("UPDATE world_events SET at = ? WHERE action = 'made'").run(new Date(Date.now() - 3_600_000).toISOString());

  // Asked and answered: kept, with the card the answer named, for the one who asked only.
  assert.equal((await member('POST', `/boards/${board}/ask`, { question: '문 닫기는 누가 맡았어?', screen: 'kanban' })).status, 200);
  const kept = (await member('GET', '/mira/talks')).data;
  assert.deepEqual(kept.talks.map((t: { question: string; answer: string }) => [t.question, t.answer]), [['문 닫기는 누가 맡았어?', '#1 문 닫기는 담당자가 없습니다.']]);
  assert.equal(kept.on, true);
  assert.deepEqual(JSON.parse((db.prepare('SELECT cards FROM mira_talks').get() as { cards: string }).cards), [card], 'the card it named');
  assert.equal((await admin('GET', '/mira/talks')).data.talks.length, 0, 'not even an administrator sees it');
  assert.match(reads[0], /- 나와 나눈 이야기: /, 'a world in view where Mira keeps what is said');

  // Asked again of it after the card changed: told what was said then, the card as it is now, and what changed since.
  await new Promise((done) => setTimeout(done, 5));
  await admin('PATCH', `/cards/${card}`, { assigneeId: ids['팀원'] });
  assert.equal((await member('POST', `/boards/${board}/ask`, { question: '지난번에 물어본 카드 지금은 누가 맡았어?', screen: 'kanban' })).status, 200);
  const memory = told.at(-1)!;
  assert.match(memory, /^기억\n/);
  assert.match(memory, /물음: 문 닫기는 누가 맡았어\?\n미라의 답 \(그때\): #1 문 닫기는 담당자가 없습니다\.\n그 카드의 지금:\n- #1 문 닫기 \(웹 보드\) · '할 일' 열 · 담당 팀원\n  그 뒤 바뀐 것: [^\n]+ 관리자님이 담당자를 바꿈, 없음에서 '팀원'\(으\)로/);
  assert.equal((await member('GET', '/mira/talks')).data.talks.length, 2, 'that too is kept');

  // Not told again of a board one may no longer see.
  const shut = (await admin('POST', '/boards', { name: '인사', isPublic: false })).data.id;
  const me = { id: ids['팀원'], name: '팀원' } as User;
  const x = { all: (sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as never[])) as never[], get: (sql: string, ...args: unknown[]) => db.prepare(sql).get(...(args as never[])) as never, run: (sql: string, ...args: unknown[]) => db.prepare(sql).run(...(args as never[])) };
  keepTalk(x as never, me, { world: 'board', boardId: shut, question: '연봉 조정은?', answer: '동결입니다.' });
  assert.doesNotMatch(memoryFacts(x, me, '지난번에 물어본 연봉'), /연봉|동결/);
  // Of a time: the talks of then, by when they were, not by the word; the latest of them where there are more.
  const keep = db.prepare("INSERT INTO mira_talks (user_id, at, world, board_id, world_no, question, answer) VALUES (?, ?, 'use', NULL, 0, ?, '답')");
  keep.run(me.id, new Date(Date.now() - 86_400_000).toISOString(), '오늘 회의실 예약은?');
  for (const [i, q] of ['오늘 작업 내역은?', '휴지통 어디 있어?', '채팅 기능 있어?'].entries()) keep.run(me.id, new Date(Date.now() - (30 - i) * 60_000).toISOString(), q);
  const today = memoryFacts(x, me, '내가 오늘 무슨 말 했더라');
  assert.match(today, /묻는 사람이 오늘, [^\n]+에 미라와 나눈 대화는 5개입니다\. 모두 오래된 것부터 적었습니다\./);
  assert.match(today, /물음: 오늘 작업 내역은\?[\s\S]*물음: 휴지통 어디 있어\?[\s\S]*물음: 채팅 기능 있어\?/, 'those of today, the oldest first, though only one says 오늘');
  assert.doesNotMatch(today, /회의실/, 'not yesterday\'s, which says 오늘');
  db.prepare("DELETE FROM mira_talks WHERE answer = '답'").run();

  // Turned off by them: nothing kept, and no world of it in view; what is kept stays until it is deleted.
  await member('PATCH', '/me/settings', { miraMemory: false });
  await member('POST', `/boards/${board}/ask`, { question: '마감 지난 일은?', screen: 'kanban' });
  assert.doesNotMatch(reads.at(-1)!, /나와 나눈 이야기/);
  const off = (await member('GET', '/mira/talks')).data;
  assert.equal(off.on, false);
  assert.equal(off.talks.length, 3);
  await member('PATCH', '/me/settings', { miraMemory: true });

  // Turned off for the team by the 슈퍼관리자.
  assert.equal((await admin('PATCH', '/ai/features', { memory: false })).status, 200);
  await member('POST', `/boards/${board}/ask`, { question: '진행 중인 일은?', screen: 'kanban' });
  assert.equal((await member('GET', '/mira/talks')).data.talks.length, 3);
  assert.equal((await member('GET', '/mira/talks')).data.teamOn, false);
  await admin('PATCH', '/ai/features', { memory: true });

  // Deleted, one, then all; another's not.
  const [latest] = (await member('GET', '/mira/talks')).data.talks;
  await admin('DELETE', `/mira/talks/${latest.id}`);
  assert.equal((await member('GET', '/mira/talks')).data.talks.length, 3, 'not by someone else');
  await member('DELETE', `/mira/talks/${latest.id}`);
  assert.equal((await member('GET', '/mira/talks')).data.talks.length, 2);
  await member('DELETE', '/mira/talks');
  assert.equal((await member('GET', '/mira/talks')).data.talks.length, 0);
});
