import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { HELP_READ_SYSTEM, NOT_FOUND, rolesOf } from '../server/help.ts';
import { worldNamed, worldsText } from '../server/worlds.ts';
import { pageText, readManual, toDoc } from '../server/manual.ts';
import type { BoardDetail, BoardItem } from '../shared/types.ts';
import { hasPlace, isOn, isReached, isUiPlace, isUiScreen, MANUAL_PLACES, placeOfPage, UI_PLACES, UI_SCREENS, uiMapPage, wayTo } from '../shared/uiWorld.ts';

process.env.HELP_GREETING = 'off';
process.env.AI_SETUP_CHECK = 'off';
const temp = mkdtempSync(join(tmpdir(), 'mira-manual-'));
after(() => rmSync(temp, { recursive: true, force: true }));

/** A server whose manual is the one in `dir`, written once a 슈퍼관리자 sets it up, as the real one starts it. */
function server(llmUrl?: string) {
  const dataDir = mkdtempSync(join(temp, 'data-'));
  const db = openDb(':memory:');
  const app = createApp(db, join(dataDir, 'files'), llmUrl ? { url: llmUrl } as never : undefined, undefined, null, null);
  const client = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') ?? '';
      return { status: res.status, data: (type.includes('json') && !type.includes('ndjson') ? await res.json() : new Uint8Array(await res.arrayBuffer())) as any };
    };
  };
  const join_ = async (by: ReturnType<typeof client>, email: string, role?: string) => {
    const call = client();
    const { token } = (await by('POST', '/invites', role ? { role } : undefined)).data;
    assert.equal((await call('POST', `/invites/${token}`, { name: email.split('@')[0], email, password: 'password-1' })).status, 200);
    return call;
  };
  return { db, app, client, join: join_ };
}

test('the manual of the code is whole: every page has a title, links lead to its pages, and every picture is there and shown', () => {
  const manual = readManual('ko')!;
  assert.ok(manual.pages.length > 100);
  const slugs = new Set(manual.pages.map((p) => p.slug));
  const pictures = new Set<string>();
  for (const p of manual.pages) {
    toDoc(p.body, (href) => {
      if (href.startsWith('page:')) assert.ok(slugs.has(href.slice(5)), `${p.where}: 없는 페이지 ${href}`);
      else assert.match(href, /^https?:\/\//, `${p.where}: ${href}`);
      return href;
    }, (shot) => {
      assert.ok(manual.shots.has(shot), `${p.where}: 그림이 없습니다 shot:${shot}`);
      pictures.add(shot);
      return null;
    });
  }
  assert.deepEqual([...manual.shots.keys()].filter((s) => !pictures.has(s)), [], 'no picture that no page shows');
});

test('Markdown becomes the editor\'s document', () => {
  const doc = toDoc('## 하는 법\n\n1. **보드 메뉴**를 누릅니다.\n   - 안쪽 `코드`\n2. [다음](page:b)\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |\n\n![그림](shot:x)\n', (h) => `/to/${h}`, (name, alt) => ({ type: 'image', attrs: { file: name, name: alt } }));
  assert.deepEqual(doc.content!.map((n) => n.type), ['heading', 'orderedList', 'table', 'image']);
  const list = doc.content![1];
  assert.deepEqual(list.attrs, { start: 1 });
  assert.equal(list.content![0].content![1].type, 'bulletList', 'a list inside an item');
  assert.deepEqual(list.content![0].content![0].content![0], { type: 'text', text: '보드 메뉴', marks: [{ type: 'bold' }] });
  assert.deepEqual((list.content![1].content![0].content![0] as any).marks, [{ type: 'link', attrs: { href: '/to/page:b' } }]);
  assert.equal(doc.content![2].content![0].content![0].type, 'tableHeader');
});

/** A small manual of its own, to change. */
function smallManual() {
  const dir = mkdtempSync(join(temp, 'manual-'));
  const write = (path: string, text: string) => { mkdirSync(join(dir, 'ko', path, '..'), { recursive: true }); writeFileSync(join(dir, 'ko', path), text); };
  write('01-시작/index.md', '# 시작하기\n\n먼저 [보드](page:보드)를 봅니다.\n\n![첫 화면](shot:board)\n');
  write('01-시작/01-보드.md', '# 보드 보기\n\n보드입니다.\n\n## 누가 할 수 있나요\n\n**모두** 합니다.\n\n## 관련 페이지\n\n- [시작](page:시작)\n');
  write('01-시작/02-카드.md', '# 카드\n\n카드입니다.\n\n## 누가 할 수 있나요\n\n서브관리자와 슈퍼관리자.\n');
  write('shots/board.webp', 'picture-1');
  return { dir, write };
}

const manualOf = async (call: (m: string, p: string) => Promise<{ data: any }>) => {
  const board = ((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.isManual);
  if (!board) return null;
  const detail = (await call('GET', `/boards/${board.id}`)).data as BoardDetail;
  return { board, detail, byTitle: (t: string) => detail.cards.find((c) => c.title === t)! };
};

test('the server writes the manual to a board of its own once there is a 슈퍼관리자, and again only where it changed, keeping the numbers of its pages', async () => {
  const { dir, write } = smallManual();
  const s = server();
  assert.deepEqual(s.app.manual.start(dir), { ko: 'waiting' }, 'nobody yet to stand as who made it');
  const admin = s.client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const member = await s.join(admin, 'member@example.com');

  const first = (await manualOf(member))!;
  assert.ok(first, 'everyone on the team sees it');
  assert.deepEqual([first.board.name, first.board.kind, first.board.isPublic], ['Mira Task 사용법', 'docs', true]);
  assert.deepEqual(first.detail.cards.map((c) => c.title), ['시작하기', '보드 보기', '카드']);
  assert.equal(first.byTitle('보드 보기').pageParentId, first.byTitle('시작하기').id, 'a page is under its chapter');
  assert.equal(first.detail.isOwner, false, 'nobody runs it');
  assert.equal(first.detail.canWork, false);
  const start = (await member('GET', `/cards/${first.byTitle('시작하기').id}`)).data;
  const text = JSON.stringify(start.description);
  assert.ok(text.includes(`"/b/${first.board.id}/${first.byTitle('보드 보기').number}"`), 'a link to a page goes to its number');
  const picture = start.description.content.find((n: { type: string }) => n.type === 'image');
  assert.equal(picture.attrs.name, '첫 화면');
  assert.equal(new TextDecoder().decode((await member('GET', `/files/${picture.attrs.file}`)).data), 'picture-1');
  assert.deepEqual(s.app.manual.put(), { ko: 'same' }, 'not written again as it is');

  // A new version: a page changed, one gone, one new, a picture changed.
  write('01-시작/01-보드.md', '# 보드 둘러보기\n\n바뀐 글입니다.\n');
  rmSync(join(dir, 'ko', '01-시작', '02-카드.md'));
  write('01-시작/03-라벨.md', '# 라벨\n\n라벨입니다.\n');
  write('shots/board.webp', 'picture-2');
  assert.deepEqual(s.app.manual.put(), { ko: 'changed' });
  const second = (await manualOf(member))!;
  assert.equal(second.board.id, first.board.id);
  assert.deepEqual(second.detail.cards.map((c) => c.title), ['시작하기', '보드 둘러보기', '라벨']);
  assert.equal(second.byTitle('보드 둘러보기').number, first.byTitle('보드 보기').number, 'a page keeps its number');
  assert.equal(second.byTitle('보드 둘러보기').id, first.byTitle('보드 보기').id);
  assert.ok(second.byTitle('라벨').number > first.byTitle('카드').number, 'a new page takes a new number');
  const again = (await member('GET', `/cards/${second.byTitle('시작하기').id}`)).data;
  const shown = again.description.content.find((n: { type: string }) => n.type === 'image').attrs.file;
  assert.notEqual(shown, picture.attrs.file);
  assert.equal(new TextDecoder().decode((await member('GET', `/files/${shown}`)).data), 'picture-2');
  assert.equal((await member('GET', `/files/${picture.attrs.file}`)).status, 404, 'the old picture is gone');

  // Restarted, the same manual is left as it is.
  assert.deepEqual(s.app.manual.start(dir), { ko: 'same' });
});

test('nobody changes the manual, a 슈퍼관리자 neither, and the team\'s search leaves it out', async () => {
  const { dir } = smallManual();
  const s = server();
  s.app.manual.start(dir);
  const admin = s.client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const member = await s.join(admin, 'member@example.com');
  const { board, detail, byTitle } = (await manualOf(admin))!;
  const page = byTitle('보드 보기');
  const column = detail.columns[0].id;
  for (const [who, call] of [['super', admin], ['member', member]] as const) {
    const refused = [
      await call('PATCH', `/cards/${page.id}`, { title: '바꿈' }),
      await call('POST', `/cards/${page.id}/comments`, { body: '댓글' }),
      await call('DELETE', `/cards/${page.id}`),
      await call('POST', `/boards/${board.id}/cards`, { columnId: column, title: '새 페이지' }),
      await call('PATCH', `/boards/${board.id}`, { name: '내 사용법' }),
      await call('DELETE', `/boards/${board.id}`),
      await call('POST', `/boards/${board.id}/close`, {}),
      await call('PUT', `/boards/${board.id}/public`, { isPublic: false }),
      await call('POST', `/boards/${board.id}/move-out`, { passphrase: 'a-long-passphrase' }),
    ];
    assert.deepEqual(refused.map((r) => r.status >= 400), refused.map(() => true), `${who}: ${JSON.stringify(refused.map((r) => r.status))}`);
  }
  assert.match((await member('PATCH', `/cards/${page.id}`, { title: '바꿈' })).data.error, /사용법은 새 버전이 나올 때마다/);
  assert.equal((await manualOf(admin))!.byTitle('보드 보기').id, page.id, 'as it was');

  // Searched for among the work of the team, it is not there; in its own board, it is.
  const work = (await admin('GET', '/boards')).data.find((b: BoardItem) => b.isPersonal).id;
  await admin('POST', `/boards/${work}/cards`, { columnId: ((await admin('GET', `/boards/${work}`)).data as BoardDetail).columns[0].id, title: '보드 정리' });
  assert.deepEqual((await admin('GET', `/search?q=${encodeURIComponent('보드')}`)).data.map((h: { title: string }) => h.title), ['보드 정리']);
  assert.deepEqual((await admin('GET', `/search?q=${encodeURIComponent('보드')}&board=${board.id}`)).data.map((h: { title: string }) => h.title).sort(), ['보드 보기', '시작하기']);
});

test('a manual taken in before as a board file becomes the manual', async () => {
  const { dir } = smallManual();
  const s = server();
  const admin = s.client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const id = (await admin('POST', '/boards', { name: 'Mira Task 사용법', kind: 'docs', isPublic: true })).data.id as number;
  const column = ((await admin('GET', `/boards/${id}`)).data as BoardDetail).columns[0].id;
  await admin('POST', `/boards/${id}/cards`, { columnId: column, title: '예전 페이지' });
  s.db.prepare("UPDATE boards SET move_id = 'mira-task-manual-ko' WHERE id = ?").run(id);
  assert.deepEqual(s.app.manual.start(dir), { ko: 'changed' });
  const { board, detail } = (await manualOf(admin))!;
  assert.equal(board.id, id, 'the same board');
  assert.deepEqual(detail.cards.map((c) => c.title), ['시작하기', '보드 보기', '카드'], 'its pages written again');
  assert.equal((await admin('GET', '/boards')).data.filter((b: BoardItem) => b.name === 'Mira Task 사용법').length, 1);
});

test('도움말 answers from the pages of the manual that the question is about, links them, and says whom to ask for what only admins do', async () => {
  const requests: any[] = [];
  const reads: any[] = [];
  const llm = createServer(async (req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'small', type: 'llm', state: 'loaded' }] }));
    if (req.method !== 'POST') return res.writeHead(404).end('{}');
    let text = '';
    for await (const chunk of req) text += chunk;
    const request = JSON.parse(text);
    if (!request.messages) return res.writeHead(404).end('{}'); // no model for meanings here
    const line = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
    const [{ content: system }, { content: asked }] = request.messages;
    // The question read first: what the one who asks wants, and the pages of the contents that do it.
    if (system.startsWith(HELP_READ_SYSTEM)) {
      reads.push(request);
      const now = asked.split('# 질문\n').at(-1);
      const read = /DM/.test(now) ? { need: '다른 사람에게 글로 말하기', pages: ['3. 카드: 카드', '없는 페이지'] }
        : /복사/.test(now) ? { need: '카드를 똑같이 하나 더 만들기', pages: ['카드'], has: '비슷한 것만' }
        : /CSV/.test(now) ? { need: '보드의 카드를 표로 받기', pages: ['CSV 받기'], has: '있음' }
        : /새 .*보드/.test(now) ? { need: '보드 새로 만들기', pages: ['새 칸반 만들기'], has: '있음' }
        : /카드 상태/.test(now) ? { need: '카드 상태 바꾸기', pages: [{ title: '상태 바꾸기', has: '있음' }] }
        : /어디/.test(now) ? { need: '보드 보기', pages: ['보드 보기'], has: '있음' }
        : { need: now, pages: [] };
      return res.end(line({ content: '```json\n' + JSON.stringify(read) + '\n```' }) + line({}, 'stop') + 'data: [DONE]\n\n');
    }
    requests.push(request);
    res.end(line({ content: '보드 메뉴를 누르세요.' }) + line({}, 'stop') + 'data: [DONE]\n\n');
  });
  await new Promise<void>((done) => llm.listen(0, '127.0.0.1', done));
  after(() => { llm.closeAllConnections(); llm.close(); });
  const { dir, write } = smallManual();
  // Pages of ways that begin on the screen, by the names of the manual's own, which the map joins to places.
  write('01-시작/03-CSV-내보내기.md', '# CSV 받기\n\n표로 받습니다.\n\n## 누가 할 수 있나요\n\n모든 팀원.\n\n## 하는 법\n\n1. 메뉴를 누릅니다.\n');
  write('01-시작/04-보드-만들기.md', '# 새 칸반 만들기\n\n새로 만듭니다.\n\n## 누가 할 수 있나요\n\n서브관리자와 슈퍼관리자.\n\n## 하는 법\n\n1. 목록을 엽니다.\n');
  write('01-시작/05-카드-상태.md', '# 상태 바꾸기\n\n다음으로 옮깁니다.\n\n## 누가 할 수 있나요\n\n모든 팀원.\n\n## 하는 법\n\n1. 상태를 누릅니다.\n');
  const s = server(`http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1`);
  s.app.manual.start(dir);
  const admin = s.client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const member = await s.join(admin, 'member@example.com');
  const { board, byTitle } = (await manualOf(member))!;
  const ask = async (call: typeof member, question: string, screen?: string) => {
    const res = await call('POST', '/ai/help', { question, ...(screen && { screen }) });
    return { status: res.status, lines: res.status === 200 ? new TextDecoder().decode(res.data).trim().split('\n').map((l) => JSON.parse(l)) : res.data };
  };

  const answered = await ask(member, '보드는 어떻게 보나요?');
  assert.equal(answered.status, 200);
  assert.deepEqual(answered.lines[0].sources.map((p: { title: string; path: string }) => [p.title, p.path]), [
    ['보드 보기', `/b/${board.id}/${byTitle('보드 보기').number}`],
    ['시작하기', `/b/${board.id}/${byTitle('시작하기').number}`],
  ], 'the pages it was from first, with links that the server makes');
  assert.deepEqual(answered.lines.slice(1), [{ text: '보드 메뉴를 누르세요.' }, { done: true }]);
  const prompt = requests[0].messages[1].content as string;
  assert.match(prompt, /# 묻는 사람의 권한 \(서버가 확인한 사실\)\n- 역할: 일반멤버\n- 보드 보기: 할 수 있음/, 'what the one who asks may do, as the server says');
  assert.match(prompt, /## 보드 보기 \(시작하기\)\n보드입니다\./);
  assert.match(prompt, /모두 합니다\./, 'without the Markdown');
  assert.match(prompt, /\(화면: 첫 화면\)/, 'a picture by what it shows');
  assert.doesNotMatch(prompt, /관련 페이지/, 'not the list of the pages beside it');
  assert.equal(answered.lines[0].onlyFor, undefined, 'everyone may');
  assert.equal(answered.lines[0].understood, undefined, 'the page found is named in the question');
  assert.match(reads[0].messages[0].content, /## 시작하기: [^\n]*\n- 보드 보기: /, 'read by the contents of the manual');
  assert.equal(reads[0].temperature, 0, 'read the same each time');

  // What only admins do: the page says whom to ask, to one who is not one, and to them nothing.
  assert.deepEqual((await ask(member, '카드 설명')).lines[0].onlyFor, ['super', 'admin']);
  assert.match(requests.at(-1).messages[1].content, /- 역할: 일반멤버\n- 카드: 할 수 없음\. 서브관리자와 슈퍼관리자가 합니다\./, 'and the AI is told it as a fact');
  assert.equal((await ask(admin, '카드 설명')).lines[0].onlyFor, undefined);

  // A question that no page is about is not asked of the AI.
  const none = await ask(member, '날씨는 어때요?');
  assert.deepEqual(none.lines, [{ sources: [], notFound: true }, { text: NOT_FOUND }, { done: true }]);
  assert.equal(requests.length, 3);

  // A question that names the thing otherwise than the manual: read by what it wants, it finds the page that does it,
  // and the screen says how it was read.
  const read = await ask(member, 'DM 보내려면?');
  assert.deepEqual(read.lines[0].sources.map((p: { title: string }) => p.title), ['카드']);
  assert.equal(read.lines[0].understood, '다른 사람에게 글로 말하기');
  assert.match(requests[3].messages[1].content, /## 카드 \(시작하기\)/, 'answered from the page that does it');
  assert.doesNotMatch(requests[3].messages[1].content, /다른 사람에게 글로 말하기|질문을 읽은 결과/, 'and from it only: the reading finds, the manual says');

  // Read as wanting what no page does, only something near it: the AI is told so, as a reading, not a fact.
  await ask(member, '카드 복사할 수 있어?');
  assert.match(requests[4].messages[1].content, /# 질문을 읽은 결과 \(AI의 해석, 사실이 아님\)\n묻는 사람이 하려는 일: 카드를 똑같이 하나 더 만들기\n사용법에 그 일 자체는 없고/);

  // A new question after one before is read as itself: the one before is there apart, for a question that points to it.
  await member('POST', '/ai/help', { question: '보드는 어떻게 보나요?', turns: [{ role: 'me', text: 'DM 보내려면?' }, { role: 'ai', text: '1:1 대화를 쓰세요.' }] });
  assert.match(reads.at(-1).messages[1].content, /^# 앞의 질문\n- DM 보내려면\?\n\n# 세계\n- 사용법: [^\n]+\n- 팀: [^\n]+\n- 최근 활동: [^\n]+\n- 나와 나눈 이야기: [^\n]+\n\n# 질문\n보드는 어떻게 보나요\?$/, 'the worlds in view, no board where none is open, nor the calendar where it asks of no day; nothing found that it names in those looked in first');
  assert.equal(requests.length, 6);

  // Read, nothing in the manual does what is wanted, and the question names no page: not asked of the AI.
  assert.deepEqual((await ask(member, '모바일 앱 있어?')).lines[0], { sources: [], notFound: true });
  assert.equal(requests.length, 6);

  // Where to do it, as the page the AI read the question to want begins on the screen, the AI picking no place itself:
  // where the one who asks has it, and nowhere where they have not, nor for a page that begins nowhere on it.
  assert.doesNotMatch(reads[0].messages[0].content, /# 화면|addCard/, 'the AI reads the contents only');
  assert.equal((await ask(member, 'CSV로 받으려면?')).lines[0].place, 'boardCsv');
  assert.equal((await ask(member, '새 보드 만들기')).lines[0].place, undefined, 'only administrators have it');
  assert.equal((await ask(admin, '새 보드 만들기')).lines[0].place, 'newKanban');
  assert.equal((await ask(admin, '새 문서 보드 만들기')).lines[0].place, 'newDocs', 'of the ways of the page, by the words of what is asked');
  assert.equal((await ask(member, '보드는 어디서 봐?')).lines[0].place, undefined, 'none such');
  // What is in view, which the answer is told as a fact, and where the place is not on it, that it begins there.
  assert.equal((await ask(member, '카드 상태 바꾸려면?', 'docs')).lines[0].place, 'cardStatus');
  assert.match(requests.at(-1).messages[1].content, /# 지금 화면 \(서버가 확인한 사실\)\n- 문서 보드\n- 시작할 곳 '카드 상태'은 칸반 보드에서 연 카드에 있어 지금 화면에는 없습니다\. 그 화면으로 가는 안내는 Mira Task가 답 옆에 따로 하니, 화면을 옮기는 이야기는 쓰지 말고 페이지의 단계만 쓰세요\./, 'the way there said by the app, not the AI');
  await ask(member, '카드 상태 바꾸려면?', 'card');
  assert.doesNotMatch(requests.at(-1).messages[1].content, /시작할 곳/, 'in view');
  assert.equal((await ask(member, '카드 상태 바꾸려면?', 'nowhere')).status, 400, 'a screen of the map only');

  // Where the AI is off, or its chat is, nobody asks.
  assert.equal((await admin('PATCH', '/ai/feature', { enabled: false })).status, 200);
  assert.equal((await ask(member, '보드 보기')).status, 403);
});

test('the map of the screen: the way to a place from what is in view, the screen to go to where nothing here leads there', () => {
  const way = (key: Parameters<typeof wayTo>[0], now: Parameters<typeof wayTo>[1]) => { const { go, press } = wayTo(key, now); return { go, press }; };
  for (const [key, s] of Object.entries(UI_SCREENS)) {
    if (s.in) assert.ok(isUiScreen(s.in), `${key} is in ${s.in}`);
    if (s.enter) assert.ok(isUiPlace(s.enter), `${key} is entered by ${s.enter}`);
  }
  assert.deepEqual(way('addCard', 'docs'), { go: 'kanban', press: ['addCard'] });
  assert.deepEqual(way('addCard', 'process'), { go: null, press: ['addCard'] }, 'a process board is one of kanban');
  assert.deepEqual(way('cardStatus', 'docs'), { go: 'kanban', press: ['anyCard', 'cardStatus'] }, 'and a card opened there');
  assert.deepEqual(way('cardStatus', 'kanban'), { go: null, press: ['anyCard', 'cardStatus'] });
  assert.deepEqual(way('cardStatus', 'card'), { go: null, press: ['cardStatus'] });
  assert.deepEqual(way('cardMove', 'kanban'), { go: null, press: ['anyCard', 'cardMenu', 'cardMove'] });
  assert.deepEqual(way('boardCsv', 'docs'), { go: null, press: ['boardMenu', 'boardCsv'] }, 'on every board');
  assert.deepEqual(way('boardCsv', 'any'), { go: 'board', press: ['boardMenu', 'boardCsv'] });
  assert.deepEqual(way('process', 'kanban'), { go: 'process', press: ['process'] });
  assert.deepEqual(way('adminAi', 'card'), { go: null, press: ['admin', 'adminAi'] }, 'the top bar is on every screen');
  assert.equal(isReached('anyCard', 'card'), true, 'a card pressed to open, where one is open');
  assert.equal(isReached('anyCard', 'kanban'), false);
  assert.equal(isReached('addCard', 'kanban'), false, 'a place pressed for itself');
  assert.deepEqual(wayTo('cardStatus', 'docs').screens, ['kanban', 'card'], 'said as the manual says how');
  assert.ok(isOn('card', 'board') && !isOn('docs', 'kanban'));
  // The manual's page of the map is written from it, and stays so.
  const titles = new Map(readManual('ko')!.pages.map((p) => [p.slug, p.title]));
  assert.equal(readFileSync('docs/manual/ko/01-시작하기/06-화면-지도.md', 'utf8'), uiMapPage((slug) => titles.get(slug)!), 'npm run ui-map writes it again');
});

test('the worlds Mira answers from say what each holds, and the one the AI names is taken of those in view only', () => {
  const text = worldsText(['use', 'board'], '웹사이트 개편');
  assert.match(text, /^- 사용법: [^\n]+ 예: [^\n]+\n- 이 보드 \(웹사이트 개편\): [^\n]+ 예: /);
  assert.equal(worldNamed('이 보드', ['use', 'board']), 'board');
  assert.equal(worldNamed('이 보드 (웹사이트 개편)', ['use', 'board']), 'board');
  assert.equal(worldNamed(' 사용법 ', ['use', 'board']), 'use');
  assert.equal(worldNamed('이 보드', ['use']), null, 'not one in view');
  assert.equal(worldNamed('팀', ['use', 'board']), null);
  assert.equal(worldNamed(undefined, ['use']), null);
});

test('who may do what a page is about is read from it where it says roles only', () => {
  const pages = new Map(readManual('ko')!.pages.map((p) => [p.slug, pageText(p)]));
  const of = (slug: string) => rolesOf(pages.get(slug)!);
  assert.deepEqual(of('백업'), ['super']);
  assert.deepEqual(of('보드-만들기'), ['super', 'admin']);
  assert.deepEqual(of('팀원-초대'), ['super', 'admin'], 'what each may invite aside');
  assert.equal(of('2단계-인증'), null, 'everyone');
  assert.equal(of('카드-만들기'), null, 'the members of a board');
  assert.equal(of('보드-공유'), null, 'one thing by one, another by another');
  assert.equal(of('틀-만들기'), null, 'more than roles is said');
});

test('the map of the manual and of the screen are joined: each page of a way begins at a place, or none, which is one of the screen', () => {
  const pages = readManual('ko')!.pages;
  const slugs = new Set(pages.map((p) => p.slug));
  for (const p of pages.filter((p) => /(?:^|\n)## (?:\S+ )?\S+는 법\n/.test(pageText(p)))) assert.ok(Object.hasOwn(MANUAL_PLACES, p.slug), `${p.slug} says where it begins`);
  for (const [slug, at] of Object.entries(MANUAL_PLACES)) {
    assert.ok(slugs.has(slug), `${slug} is a page`);
    for (const key of at === null ? [] : typeof at === 'string' ? [at] : Object.values(at)) assert.ok(key === null || isUiPlace(key), `${slug}: ${key}`);
  }
  assert.equal(placeOfPage('카드-만들기', '카드 만들려면?'), 'addCard');
  assert.equal(placeOfPage('CSV-내보내기', ''), 'boardCsv', 'in the board menu, the thing in it');
  assert.equal(placeOfPage('지운-페이지', '지운 페이지 되살리려면?'), 'boardDeleted', 'of its two ways, by what is asked');
  assert.equal(placeOfPage('지운-페이지', '페이지 지우려면?'), 'trash');
  assert.equal(placeOfPage('지운-카드', '삭제한 카드 복구'), 'boardDeleted', 'the words of the way first, as they are in the table');
  assert.equal(placeOfPage('지운-페이지', '휴지통 어디 있어?'), 'trash', 'where the trash is: at the foot of the strip, not the menu of what was deleted');
  assert.equal(placeOfPage('지운-카드', '휴지통에서 되살리려면?'), 'boardDeleted');
  assert.equal(placeOfPage('지운-카드', '휴지통 어디 있어?', '삭제한 항목을 복구하는 곳'), 'trash', 'the words of the question before what the AI read it as');
  assert.equal(placeOfPage('보드-만들기', '문서 보드 만들려면'), 'newDocs');
  assert.equal(placeOfPage('보드-만들기', '보드 만들려면'), 'newKanban');
  assert.equal(placeOfPage('서버-상태', ''), null, 'a command on the server');
  assert.equal(placeOfPage('역할과-권한', ''), undefined, 'no way of doing anything');
});

test('the screen\'s world: each place is inside places of it, who has it has what it is in, and the page marks what it names', () => {
  for (const [key, p] of Object.entries(UI_PLACES)) {
    if (p.within) assert.ok(isUiPlace(p.within), `${key} is within ${p.within}`);
    assert.ok(p.name && p.where && p.at, key);
  }
  assert.equal(hasPlace('boardCsv', 'member'), true);
  assert.equal(hasPlace('newKanban', 'member'), false);
  assert.equal(hasPlace('adminAi', 'admin'), false, 'a tab only a 슈퍼관리자 has');
  assert.equal(hasPlace('adminHolidays', 'admin'), true);
  assert.equal(hasPlace('adminHolidays', 'member'), false, 'in the window of 관리, which members have not');
  // Every place the page is to mark is marked there, and every mark is a place.
  const web = readdirSync('web/src').filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(`web/src/${f}`, 'utf8')).join('\n');
  const marked = new Set([...web.matchAll(/data-place="([A-Za-z]+)"/g)].map((m) => m[1]));
  for (const key of marked) assert.ok(isUiPlace(key), `marked ${key}`);
  for (const [key, p] of Object.entries(UI_PLACES)) {
    const mark = /\[data-place="([A-Za-z]+)"\]/.exec(p.at)?.[1];
    if (mark) assert.ok(marked.has(mark), `${key} is marked on the page`);
  }
});

