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
import { ALSO_RULE, within } from '../server/worldSearch.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-worlds-'));
after(() => rmSync(temp, { recursive: true, force: true }));

test('a question is read over what every world has of it, and answered with the facts of each world it asks of', async () => {
  // A model that reads a question of two things as of the board and the team, or of the manual and the board.
  const reads: string[] = [];
  const told: { system: string; prompt: string }[] = [];
  const llm = createServer(async (req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'small', type: 'llm', state: 'loaded' }] }));
    let text = '';
    for await (const chunk of req) text += chunk;
    const request = JSON.parse(text || '{}');
    if (!request.messages) return res.writeHead(404).end('{}');
    const line = (delta: object, finish_reason: string | null = null, logprobs?: object) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason, ...(logprobs && { logprobs }) }] })}\n\n`;
    const [{ content: system }, { content: asked }] = request.messages;
    // Where asked how sure it was: all it wrote one token, held at 0.8.
    const said = (content: string) => request.logprobs && { content: [{ token: content, bytes: [...new TextEncoder().encode(content)], logprob: Math.log(0.8) }] };
    const end = (content: string) => res.end(line({ content }, null, said(content)) + line({}, 'stop') + 'data: [DONE]\n\n');
    if (system.startsWith(HELP_READ_SYSTEM)) {
      reads.push(asked);
      const q = asked.split('# 질문\n').at(-1);
      return end(JSON.stringify(/물어본/.test(q) ? { need: q, pages: [], world: '최근 활동' }
        : /하고 있는 일/.test(q) ? { need: q, pages: [], world: '나와 나눈 이야기' }
        : /접속해 있나/.test(q) ? { need: q, pages: [], world: '팀' }
        : /찾아/.test(q) ? { need: q, pages: ['담당자 정하기'], has: '있음', world: '사용법' }
        : /보려면/.test(q) ? { need: q, pages: [], has: '없음', world: '사용법' }
        : /접속/.test(q) ? { need: q, pages: [], world: '이 보드', also: ['팀', '없는 세계', '이 보드'] }
        : /바꿔/.test(q) ? { need: q, pages: ['담당자 정하기'], has: '있음', world: '사용법', also: ['이 보드'] }
        : { need: q, pages: [], world: '이 보드', also: ['팀'] }));
    }
    told.push({ system, prompt: asked });
    end('답입니다.');
  });
  await new Promise<void>((done) => llm.listen(0, '127.0.0.1', done));
  after(() => { llm.closeAllConnections(); llm.close(); });

  const dir = mkdtempSync(join(temp, 'manual-'));
  mkdirSync(join(dir, 'ko', '01-시작'), { recursive: true });
  writeFileSync(join(dir, 'ko', '01-시작', 'index.md'), '# 시작하기\n\n[담당자](page:담당자)를 정합니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '01-담당자.md'), '# 담당자 정하기\n\n## 하는 법\n\n1. 제목 아래의 담당자를 누르고 사람을 고릅니다.\n');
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
      return { status: res.status, data: type.includes('ndjson') ? (await res.text()).trim().split('\n').map((l) => JSON.parse(l)) : type.includes('json') ? await res.json() : null } as { status: number; data: any };
    };
  };
  const admin = client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const member = client();
  await member('POST', `/invites/${(await admin('POST', '/invites')).data.token}`, { name: '팀원', email: 'member@example.com', password: 'password-1' });
  const board = (await admin('POST', '/boards', { name: '웹', isPublic: true })).data.id;
  const [todo] = (await admin('GET', `/boards/${board}`)).data.columns;
  const card = (await admin('POST', `/boards/${board}/cards`, { columnId: todo.id, title: '문 닫기' })).data.id;
  const late = (await admin('POST', `/boards/${board}/cards`, { columnId: todo.id, title: '보고서 제출' })).data.id;
  await admin('PATCH', `/cards/${late}`, { dueDate: '2020-01-02', assigneeId: null });
  // Made an hour ago, so that who it was given to after is not taken for part of making it.
  db.prepare("UPDATE world_events SET at = ? WHERE action = 'made'").run(new Date(Date.now() - 3_600_000).toISOString());
  await admin('PATCH', `/cards/${card}`, { assigneeId: (db.prepare("SELECT id FROM users WHERE name = '관리자'").get() as { id: number }).id });

  // Of the board and the team: each world looked in first, the card named and the team as it is now.
  const both = await member('POST', `/boards/${board}/ask`, { question: '문 닫기 맡은 사람 지금 접속해 있어?', screen: 'kanban' });
  assert.equal(both.status, 200);
  assert.match(reads.at(-1)!, /# 먼저 찾아본 것 \(서버가 각 세계에서 찾음\)\n- 이 보드: #1 문 닫기 · '할 일' 열 · 담당 관리자\n- 최근 활동: 최근 7일 기록 \d+건, #1 문 닫기 \(웹 보드\): [^\n]+\n\n# 질문\n/, 'only where something it names was found: not the team, which it names no one of, nor the talks, of which there are none');
  assert.deepEqual(both.data[0], { about: 'work', world: 'board', also: ['team'], sources: [], sure: { page: null, has: null, world: 0.8 } }, 'the world that answers, and the one besides; none that is not in view, and not twice');
  const answered = told.at(-1)!;
  assert.ok(answered.system.endsWith(ALSO_RULE), 'told that those are facts too');
  assert.match(answered.prompt, /# 함께 찾은 것: 팀\n## 질문에 나온 카드의 담당자와 지금 접속해 있는지 \(서버가 확인함\)\n- #1 문 닫기: 담당 관리자님, 지금 접속해 있지 않음\n함께 일하는 사람 2명 가운데 지금 Mira Task를 열어 둔 사람 1명\.\n## 지금 접속해 있음 \(1명\)\n- 팀원 \(일반멤버, 묻는 사람\)\n[\s\S]*\n\n# 질문\n문 닫기 맡은 사람 지금 접속해 있어\?$/);
  assert.match(answered.prompt, /# 질문과 관련된 카드의 내용\n- #1 문 닫기/, 'the board answers as it did');

  // Of the manual and the board: the manual answers, and the card it asks of is told besides, as it is now.
  const how = await member('POST', `/boards/${board}/ask`, { question: '문 닫기는 누가 맡았고 담당자는 어떻게 바꿔?', screen: 'kanban' });
  assert.equal(how.data[0].world, 'use');
  assert.deepEqual(how.data[0].also, ['board']);
  assert.match(told.at(-1)!.prompt, /## 담당자 정하기[\s\S]*# 함께 찾은 것: 이 보드\n- #1 문 닫기 \(웹 보드\) · '할 일' 열 · 담당 관리자\n  기록 [^\n]+: 관리자님이 담당자를 바꿈, 없음에서 '관리자'\(으\)로\n/);

  // Of one thing: nothing besides, though the AI reads the team into it, where nothing of the team was found.
  const one = await member('POST', `/boards/${board}/ask`, { question: '마감 지난 일은?', screen: 'kanban' });
  assert.deepEqual(one.data[0].also, []);
  assert.doesNotMatch(told.at(-1)!.prompt, /# 함께 찾은 것/);
  assert.ok(!told.at(-1)!.system.includes(ALSO_RULE));

  // Of what is on the board now, by the state of its cards, and of how to change it: the board's state told besides.
  const state = await member('POST', `/boards/${board}/ask`, { question: '마감 지난 카드 있어? 있으면 마감은 어떻게 바꿔?', screen: 'kanban' });
  assert.equal(state.data[0].world, 'use');
  assert.deepEqual(state.data[0].also, ['board']);
  assert.match(told.at(-1)!.prompt, /# 함께 찾은 것: 이 보드\n카드 2개 가운데 완료 0개, 남은 것 2개\. 오늘은 [^\n]+입니다\.\n## 마감이 지난 카드 \(1개\)\n- #2 보고서 제출 \(담당자 없음, 마감 2020년 1월 2일 \(목\)\)\n\n# 질문\n/, 'only the state it asks of, and not the cards its words meet besides');
  // Asked only how to find them: the manual's, without the board.
  await member('POST', `/boards/${board}/ask`, { question: '마감 지난 카드는 어떻게 찾아?', screen: 'kanban' });
  assert.doesNotMatch(told.at(-1)!.prompt, /# 함께 찾은 것/);

  // Of how to do something that the manual has no page of: said so, not answered from the team that it names.
  const how2 = await member('POST', `/boards/${board}/ask`, { question: '접속한 사람 보려면 어디를 봐?', screen: 'kanban' });
  assert.deepEqual(how2.data[0], { about: 'use', world: 'use', sources: [], notFound: true, sure: { page: null, has: 0.8, world: 0.8 } });
  assert.equal(told.length, 5, 'nothing asked of the AI');

  // Of the team, of the one who does a card: the card's, joined to whether they are online, told with the board's.
  const holder = await member('POST', `/boards/${board}/ask`, { question: '문 닫기 담당자 지금 접속해 있나?', screen: 'kanban' });
  assert.deepEqual([holder.data[0].world, holder.data[0].also], ['team', ['board']]);
  assert.deepEqual(holder.data[0].sure, { page: null, has: null, world: 0.8 }, 'how sure the reader was, of what it wrote');
  assert.match(told.at(-1)!.prompt, /# 함께 찾은 것: 이 보드\n## 질문에 나온 카드의 담당자와 지금 접속해 있는지 \(서버가 확인함\)\n- #1 문 닫기: 담당 관리자님, 지금 접속해 있지 않음\n- #1 문 닫기 \(웹 보드\)/);
  await member('POST', `/boards/${board}/ask`, { question: '문 닫기를 만든 사람 지금 접속해 있나?', screen: 'kanban' });
  assert.doesNotMatch(told.at(-1)!.prompt, /질문에 나온 카드의 담당자/, 'not where it asks of another than who does it');

  // Of what was asked before, read as of the activity that it asks nothing of: the talks answer, the board besides.
  const memberId = (db.prepare("SELECT id FROM users WHERE name = '팀원'").get() as { id: number }).id;
  db.prepare('INSERT INTO mira_talks (user_id, at, world, board_id, world_no, question, answer, cards) VALUES (?, ?, ?, ?, 0, ?, ?, ?)')
    .run(memberId, new Date(Date.now() - 86_400_000).toISOString(), 'board', board, '문 닫기 누가 맡았어?', '#1 문 닫기는 아직 맡은 사람이 없습니다.', JSON.stringify([card]));
  const before = await member('POST', `/boards/${board}/ask`, { question: '어제 물어본 문 닫기 지금은 누가 맡았어?', screen: 'kanban' });
  assert.equal(before.data[0].world, 'memory');
  assert.deepEqual(before.data[0].also, ['board']);
  // Read as of the talks, after a talk of them, though it asks nothing of them by its words: the board's.
  const mine = await member('POST', `/boards/${board}/ask`, { question: '내가 하고 있는 일을 정리해서 알려줘', screen: 'kanban', turns: [{ role: 'me', text: '내가 오늘 무슨 말 했더라' }, { role: 'ai', text: '오늘은 문 닫기를 물으셨습니다.' }] });
  assert.equal(mine.data[0].world, 'board');
  db.prepare("DELETE FROM mira_talks WHERE question LIKE '%문 닫기%' OR question LIKE '%하고 있는 일%'").run();

  // Asked again of the world as it was: the answer given then, without the AI, said to be so on the first line.
  const asked = told.length;
  const again = await member('POST', `/boards/${board}/ask`, { question: '마감 지난 일은?', screen: 'kanban' });
  assert.equal(told.length, asked, 'nothing asked of the AI');
  assert.equal(typeof again.data[0].again, 'string');
  assert.deepEqual(again.data.slice(1), [{ text: '답입니다.' }, { done: true }]);
  // Of the world changed: anew.
  await admin('PATCH', `/cards/${late}`, { priority: 'urgent' });
  const anew = await member('POST', `/boards/${board}/ask`, { question: '마감 지난 일은?', screen: 'kanban' });
  assert.equal(told.length, asked + 1);
  assert.equal(anew.data[0].again, undefined);
  // Not of another's, nor where what one says is not kept.
  await admin('POST', `/boards/${board}/ask`, { question: '마감 지난 일은?', screen: 'kanban' });
  assert.equal(told.length, asked + 2);
  await member('PATCH', '/me/settings', { miraMemory: false });
  await member('POST', `/boards/${board}/ask`, { question: '마감 지난 일은?', screen: 'kanban' });
  assert.equal(told.length, asked + 3);

  assert.equal(within('가\n나\n다', 100), '가\n나\n다');
  assert.equal(within(`${'가'.repeat(20)}\n${'나'.repeat(20)}`, 40), `${'가'.repeat(20)}\n(…더 있음)`);
});
