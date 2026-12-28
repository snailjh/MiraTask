import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// A board of Trello and a CSV file come in through 관리 → 가져오기; a board goes out as CSV and comes in again.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' }); const errs = [];
const c = await b.newContext({ viewport: { width: 1280, height: 850 }, locale: 'ko-KR', acceptDownloads: true }); const A = await c.newPage(); A.setDefaultTimeout(6000);
A.on('pageerror', (e) => errs.push('PAGE ' + e.stack)); A.on('console', (m) => m.type() === 'error' && !/status of 40[14]/.test(m.text()) && errs.push(m.text()));
let n = 0; const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `bifail-${++n}.png` }) } };
const api = async (method, path, data) => { const r = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(r.ok(), `${method} ${path}: ${r.status()}`); return r.json() };
await A.request.post(base + '/api/setup', { headers: H, data: { name: '김서연', email: 'a@example.com', password: 'password-1' } });
const admin = async () => { await A.goto(base); await A.locator('.topbar').getByRole('button', { name: /^관리/ }).click(); const d = A.getByRole('dialog', { name: '관리' }); await d.getByRole('tab', { name: '가져오기' }).click(); return d };
const boardOf = async () => { await A.waitForURL(/\/b\/\d+/); return api('GET', '/boards/' + /\/b\/(\d+)/.exec(A.url())[1]) };

const trello = {
  id: '5f1a2b3c4d5e6f', name: '홈페이지 개편',
  lists: [{ id: 'L1', name: 'Backlog', pos: 1 }, { id: 'L2', name: 'In Progress', pos: 2 }, { id: 'L3', name: 'Done', pos: 3 }, { id: 'L4', name: '옛 목록', pos: 4, closed: true }],
  labels: [{ id: 'G', name: '디자인', color: 'green' }, { id: 'R', name: '', color: 'red_dark' }],
  members: [{ id: 'M1', fullName: '김서연', username: 'seoyeon' }],
  cards: [
    { id: 'C1', name: '메인 화면 시안', idList: 'L2', pos: 1, desc: '**굵게** 쓴 설명\n\n- 하나\n- 둘', idLabels: ['G', 'R'], idMembers: ['M1'], due: '2026-12-24T09:00:00.000Z', attachments: [{ name: '참고 사이트', url: 'https://example.com/ref' }] },
    { id: 'C2', name: '로고 정리', idList: 'L3', pos: 2, desc: '', idLabels: [], idMembers: [], dateLastActivity: '2026-12-01T03:00:00.000Z' },
    { id: 'C3', name: '보관한 카드', idList: 'L1', pos: 3, closed: true },
    { id: 'C4', name: '닫은 목록의 카드', idList: 'L4', pos: 4 },
    { id: 'C5', name: '문의 양식', idList: 'L1', pos: 5, desc: '' },
  ],
  checklists: [{ id: 'K1', idCard: 'C1', name: '확인할 것', pos: 1, checkItems: [{ name: '색상', state: 'complete', pos: 1 }, { name: '글꼴', state: 'incomplete', pos: 2 }] }],
  actions: [
    { type: 'commentCard', date: '2026-12-02T01:00:00.000Z', memberCreator: { fullName: '박민수' }, data: { card: { id: 'C1' }, text: '둘째 댓글' } },
    { type: 'commentCard', date: '2026-12-01T01:00:00.000Z', memberCreator: { fullName: '김서연' }, data: { card: { id: 'C1' }, text: '첫 댓글' } },
  ],
};

await step('Trello JSON: 미리 보기에서 목록마다 컬럼, 보관된 카드는 빼고', async () => {
  const d = await admin();
  await d.getByLabel('Trello JSON 파일').setInputFiles({ name: 'trello.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(trello)) });
  await d.getByText('3개 · 댓글 2개 · 보관된 카드 2개는 빼고').waitFor();
  assert.equal(await d.getByLabel('Backlog을 넣을 컬럼').inputValue(), 'todo');
  assert.equal(await d.getByLabel('In Progress을 넣을 컬럼').inputValue(), 'doing');
  assert.equal(await d.getByLabel('Done을 넣을 컬럼').inputValue(), 'done');
  assert.equal(await d.getByLabel('김서연의 Mira 팀원').inputValue() !== '', true, '같은 이름의 팀원');
  assert.equal(await d.getByLabel('만들 보드 이름').inputValue(), '홈페이지 개편');
  await d.screenshot({ path: 'bi1-trello.png' });
  await d.getByRole('button', { name: '가져오기', exact: true }).click();
  await d.getByText('Trello에서 카드 3개를 가져왔습니다.').waitFor({ timeout: 20_000 });
  await d.getByRole('button', { name: '보드로 가기' }).click();
  const board = await boardOf();
  assert.equal(board.board.name, '홈페이지 개편');
  const at = (t) => board.cards.find((k) => k.title === t);
  const col = (t) => board.columns.find((k) => k.id === at(t).columnId).name;
  assert.deepEqual(['메인 화면 시안', '로고 정리', '문의 양식'].map(col), ['진행 중', '완료', '할 일']);
  assert.equal(at('로고 정리').doneDate, '2026-12-01');
  assert.equal(at('메인 화면 시안').dueDate, '2026-12-24');
  assert.ok(at('메인 화면 시안').assigneeId);
  assert.deepEqual(board.labels.map((l) => [l.name, l.color]).sort(), [['red', 'red'], ['디자인', 'green']]);
  assert.equal(at('메인 화면 시안').commentCount, 2);
  const detail = await api('GET', '/cards/' + at('메인 화면 시안').id);
  assert.match(detail.comments[0].body, /^Trello · 김서연 · 2026-12-01/);
  const body = JSON.stringify(detail.description);
  for (const s of ['"bold"', '"taskList"', '"checked":true', 'https://example.com/ref', '"bulletList"']) assert.ok(body.includes(s), s + ' in ' + body);
  await A.getByText('메인 화면 시안').first().waitFor();
  await A.screenshot({ path: 'bi2-trello-board.png' });
});

await step('같은 Trello 파일을 다시: 같은 보드로, 더할 것 없음', async () => {
  const d = await admin();
  await d.getByLabel('Trello JSON 파일').setInputFiles({ name: 'trello.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(trello)) });
  await d.getByText('홈페이지 개편 보드로 3개 가져온 적이 있습니다', { exact: false }).waitFor();
  await d.getByRole('button', { name: '이어서 가져오기' }).click();
  await d.getByText('Trello에서 카드 3개를 가져왔습니다.').waitFor({ timeout: 20_000 });
  await A.keyboard.press('Escape');
});

let csvBytes;
await step('보드 메뉴 → CSV로 내보내기', async () => {
  const boards = await api('GET', '/boards');
  const id = boards.find((x) => x.name === '홈페이지 개편').id;
  await A.goto(`${base}/b/${id}`);
  await A.getByRole('button', { name: '보드 메뉴' }).click();
  const [download] = await Promise.all([A.waitForEvent('download'), A.getByRole('link', { name: 'CSV로 내보내기' }).click()]);
  assert.equal(download.suggestedFilename(), '홈페이지 개편.csv');
  await download.saveAs('bi-board.csv');
  csvBytes = readFileSync('bi-board.csv');
  assert.deepEqual([...csvBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(csvBytes.toString('utf8'), /번호,제목,상태,우선순위/);
});

await step('내보낸 CSV를 다시 가져오면 새 보드로 같은 카드', async () => {
  const d = await admin();
  await d.getByLabel('CSV 파일', { exact: true }).setInputFiles({ name: '홈페이지 사본.csv', mimeType: 'text/csv', buffer: csvBytes });
  await d.getByText('3개', { exact: true }).first().waitFor();
  assert.equal(await d.getByLabel('진행 중을 넣을 컬럼').inputValue(), 'doing');
  assert.equal(await d.getByLabel('만들 보드 이름').inputValue(), '홈페이지 사본');
  await d.getByRole('button', { name: '가져오기', exact: true }).click();
  await d.getByText('CSV에서 카드 3개를 가져왔습니다.').waitFor({ timeout: 20_000 });
  await d.getByRole('button', { name: '보드로 가기' }).click();
  const board = await boardOf();
  const at = (t) => board.cards.find((k) => k.title === t);
  assert.equal(board.columns.find((k) => k.id === at('메인 화면 시안').columnId).name, '진행 중');
  assert.equal(at('메인 화면 시안').dueDate, '2026-12-24');
  assert.equal(at('메인 화면 시안').labelIds.length, 2);
});

await step('Excel이 저장한 euc-kr CSV, 상위 번호로 하위 작업, 제목 없는 줄은 빼고', async () => {
  const text = '번호,제목,상태,우선순위,담당자,마감일,상위 번호\r\nT-1,예산안 작성,진행중,높음,a@example.com,2026.12.31,\r\nT-2,"자료 수집, 정리",대기,,,12/28/2026,T-1\r\nT-3,,대기,,,,\r\n';
  const { execFileSync } = await import('node:child_process');
  const euc = execFileSync('python3', ['-c', 'import sys;sys.stdout.buffer.write(sys.stdin.read().encode("euc-kr"))'], { input: text });
  const d = await admin();
  await d.getByLabel('CSV 파일', { exact: true }).setInputFiles({ name: '예산.csv', mimeType: 'text/csv', buffer: euc });
  await d.getByText('2개 · 하위 작업 1개 · 제목 없는 줄 1개는 빼고').waitFor();
  await d.screenshot({ path: 'bi3-csv.png' });
  await d.getByRole('button', { name: '가져오기', exact: true }).click();
  await d.getByText('CSV에서 카드 2개를 가져왔습니다.').waitFor({ timeout: 20_000 });
  await d.getByRole('button', { name: '보드로 가기' }).click();
  const board = await boardOf();
  const at = (t) => board.cards.find((k) => k.title === t);
  assert.equal(at('자료 수집, 정리').parentId, at('예산안 작성').id);
  assert.equal(at('예산안 작성').priority, 'high');
  assert.equal(at('예산안 작성').dueDate, '2026-12-31');
  assert.equal(at('자료 수집, 정리').dueDate, '2026-12-28');
  assert.ok(at('예산안 작성').assigneeId);
});

await step('제목 칸이 없는 CSV와 Trello가 아닌 JSON은 올리기 전에 막음', async () => {
  const d = await admin();
  await d.getByLabel('CSV 파일', { exact: true }).setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') });
  await d.getByText('제목 칸을 찾지 못했습니다', { exact: false }).waitFor();
  await d.getByLabel('Trello JSON 파일').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
  await d.getByText('Trello 보드를 내보낸 JSON이 아닙니다.').waitFor();
  const audit = await api('GET', '/audit');
  assert.equal(audit.filter((e) => e.action === 'board-import').length, 4);
});

console.log('console errors:', [...new Set(errs)]); await b.close();
