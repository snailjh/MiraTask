// The pictures of the manual: a server of its own with empty data is filled with an example team, its screens are
// photographed in Chrome, and each goes to docs/manual/<lang>/shots/<name>.webp, which the pages there show as
// ![what it shows](shot:<name>). The server writes the manual to a board of its own from that folder (server/manual.ts).
// Run `npm run build` first, as the screens are those of the page built.
//   node scripts/manual.mjs [--lang ko]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
import { readManual } from '../server/manual.ts';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const lang = arg('lang', 'ko');
const shotsDir = new URL(`../docs/manual/${lang}/shots/`, import.meta.url).pathname;
/** How the pictures are kept: WebP, of the whole size taken, which keeps the words sharp in a third of the room of PNG. */
const QUALITY = 0.85;

// ---- A server of its own.

const PORT = 4721;
const base = `http://127.0.0.1:${PORT}`;
const data = mkdtempSync(join(tmpdir(), 'mira-manual-'));
const server = spawn('node', ['server/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: data, LLM_URL: 'http://127.0.0.1:9/v1', LABEL_DELAY: '36000000', PUBLIC_URL: '' },
  stdio: 'ignore',
});
const stop = () => { server.kill(); rmSync(data, { recursive: true, force: true }); };
process.on('exit', stop);
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(base + '/api/me')).status === 401) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

const H = { 'x-mira': '1', 'content-type': 'application/json' };
const client = () => {
  let cookie = '';
  const call = async (method, path, body, more = {}) => {
    const raw = body instanceof Uint8Array;
    const r = await fetch(base + '/api' + path, { method, headers: { ...H, ...more, cookie }, body: raw ? body : body && JSON.stringify(body) });
    const set = r.headers.getSetCookie();
    if (set.length) cookie = set.map((v) => v.split(';')[0]).join('; ');
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.headers.get('content-type')?.includes('json') ? r.json() : new Uint8Array(await r.arrayBuffer());
  };
  call.cookie = () => cookie;
  return call;
};
const password = () => randomBytes(12).toString('base64url');
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const doc = (...parts) => ({ type: 'doc', content: parts });
const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const bullets = (...items) => ({ type: 'bulletList', content: items.map((t) => ({ type: 'listItem', content: [p(t)] })) });
const h = (text) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });

// ---- The example team, in Korean.

const admin = client();
await admin('POST', '/setup', { name: '김하늘', email: 'haneul@example.com', password: password() });
await admin('PATCH', '/ai/feature', { enabled: false }); // no model runs here
await admin('PUT', '/tutorial', { state: 'later' });
const join_ = async (name, email, body, by = admin, tutorial = false) => {
  const c = client();
  const { token } = await by('POST', '/invites', body);
  await c('POST', `/invites/${token}`, { name, email, password: password() });
  if (!tutorial) await c('PUT', '/tutorial', { state: 'later' }); // only the newcomer is shown it
  return { call: c, id: (await c('GET', '/me')).user.id };
};
const lead = await join_('이도윤', 'doyoon@example.com', { role: 'admin' });
const seoyeon = await join_('박서연', 'seoyeon@example.com', undefined, lead.call);
const junho = await join_('최준호', 'junho@example.com', undefined, lead.call);
const yuna = await join_('정유나', 'yuna@example.com', undefined, lead.call);

const boardId = (await lead.call('POST', '/boards', { name: '웹사이트 개편', isPublic: true })).id;
const { columns } = await lead.call('GET', `/boards/${boardId}`);
const [todo, doing, done] = columns.map((c) => c.id);
const label = async (name, color) => (await lead.call('POST', `/boards/${boardId}/labels`, { name, color })).id;
const design = await label('디자인', 'purple'), front = await label('프론트엔드', 'blue'), bug = await label('버그', 'red'), copy = await label('콘텐츠', 'green');
const card = (columnId, title, more = {}) => lead.call('POST', `/boards/${boardId}/cards`, { columnId, title, ...more });
const hero = await card(doing, '첫 화면 배너 새로 만들기', {
  assigneeId: seoyeon.id, priority: 'high', startDate: day(-3), dueDate: day(2), labelIds: [design, front],
  description: doc(p('지금 배너를 새 일러스트와 짧은 문구로 바꿉니다.'), bullets('문구는 15자 안으로', '첫 화면에서 버튼이 보이게', '다크 모드에서도 확인'), p('문구 후보는 브랜드 문서에 있습니다. 올리기 전에 유나 님과 한 번 봅니다.')),
});
await card(doing, '사파리에서 결제가 안 되는 문제', { assigneeId: junho.id, priority: 'urgent', dueDate: day(0), labelIds: [bug, front] });
await card(doing, '요금 안내 문구 다시 쓰기', { assigneeId: yuna.id, priority: 'medium', dueDate: day(4), labelIds: [copy] });
await card(todo, '입력 양식 접근성 점검', { assigneeId: junho.id, priority: 'medium', dueDate: day(9), labelIds: [front] });
await card(todo, '고객 사례 글: 한빛상사', { assigneeId: yuna.id, priority: 'low', dueDate: day(12), labelIds: [copy] });
await card(todo, '기능 소개 아이콘 세트', { assigneeId: seoyeon.id, priority: 'medium', dueDate: day(7), labelIds: [design] });
await card(todo, '방문 통계 이벤트 설정', { priority: 'low' });
await card(done, '무드보드와 색상표', { assigneeId: seoyeon.id, labelIds: [design] });
await card(done, '사이트맵과 페이지 목록', { assigneeId: yuna.id, labelIds: [copy] });
for (const title of ['문구 15자 안으로 줄이기', '일러스트 2배 크기로 내보내기', '다크 모드 확인']) {
  await seoyeon.call('POST', `/boards/${boardId}/cards`, { columnId: todo, title, parentId: hero.id, assigneeId: seoyeon.id });
}
await yuna.call('POST', `/cards/${hero.id}/comments`, { body: '문구 후보는 브랜드 문서에 올려 두었어요. 두 번째 안이 좋아 보여요.' });
await seoyeon.call('POST', `/cards/${hero.id}/comments`, { body: '좋아요, 그걸로 갈게요. 내일까지 시안 올리겠습니다.' });

const wikiId = (await lead.call('POST', '/boards', { name: '팀 위키', kind: 'docs', isPublic: true })).id;
const wikiColumn = (await lead.call('GET', `/boards/${wikiId}`)).columns[0].id;
const wikiPage = (title, description, pageParentId = null) => lead.call('POST', `/boards/${wikiId}/cards`, { columnId: wikiColumn, title, pageParentId, description });
const onboarding = await wikiPage('새로 온 사람 안내', doc(h('첫 주에 할 일'), bullets('계정 만들고 2단계 인증 켜기', '팀 위키 읽기', '담당 보드 둘러보기')));
await wikiPage('개발 환경 준비', doc(p('저장소를 받고 안내대로 설치합니다.')), onboarding.id);
await wikiPage('자주 쓰는 링크', doc(p('사내 시스템 주소를 모았습니다.')), onboarding.id);
const meetings = await wikiPage('회의록', doc(p('주간 회의 기록입니다.')));
await wikiPage('12월 넷째 주 회의', doc(h('정한 것'), bullets('배너 시안은 금요일까지', '결제 문제는 우선 처리')), meetings.id);
await wikiPage('배포 순서', doc(p('운영 서버에 올리는 순서입니다.')));

// More of the team's work, for the pictures of the later chapters.
await admin('PUT', '/features', { workReport: true });
await lead.call('PATCH', `/boards/${boardId}/guide`, { text: doc(bullets('제목은 무엇을 하는지 동사로 끝냅니다.', '버그에는 재현 방법과 브라우저를 적습니다.', '디자인 카드에는 시안 파일을 첨부합니다.')) });
const gone = await card(todo, '오래된 배너 문구 정리');
await lead.call('DELETE', `/cards/${gone.id}`);
// Two more versions of the body, by the super admin, who may change any card on a team board.
await admin('PATCH', `/cards/${hero.id}`, { description: doc(p('지금 배너를 새 일러스트와 짧은 문구로 바꿉니다.'), bullets('문구는 15자 안으로', '첫 화면에서 버튼이 보이게', '다크 모드에서도 확인', '모바일 화면은 다음 단계에서')) });
await admin('POST', '/links', { name: '그룹웨어', url: 'https://gw.example.com' });
await admin('POST', '/links', { name: '메일', url: 'https://mail.example.com' });
await admin('POST', '/links', { name: '전자결재', url: 'https://approval.example.com' });
await lead.call('POST', '/links', { name: '디자인 시안함', url: 'https://design.example.com' });
const template = (await lead.call('POST', '/processes', { name: '신규 입사자 준비' })).id;
await lead.call('PATCH', `/processes/${template}`, {
  steps: [
    { id: 1, title: '계정 만들기', note: '메일, 메신저, Mira Task 계정을 만듭니다.', assigneeId: junho.id, days: 1, after: [] },
    { id: 2, title: '노트북 준비', note: '노트북을 받아 필요한 프로그램을 설치합니다.', assigneeId: junho.id, days: 3, after: [] },
    { id: 3, title: '자리 배치', note: '', assigneeId: yuna.id, days: 1, after: [] },
    { id: 4, title: '첫날 안내', note: '팀 소개와 업무 규칙을 안내합니다.', assigneeId: seoyeon.id, days: 1, after: [1, 2, 3] },
    { id: 5, title: '업무 교육', note: '', assigneeId: lead.id, days: 3, after: [4] },
  ],
});
const processBoard = (await lead.call('POST', `/processes/${template}/run`, { name: '신규 입사자 준비 - 한지우', startDate: day(-4), isPublic: true })).boardId;
{
  const { columns: steps, cards: stepCards } = await lead.call('GET', `/boards/${processBoard}`);
  const step = (title) => stepCards.find((c) => c.title === title);
  await junho.call('POST', `/cards/${step('계정 만들기').id}/move`, { columnId: steps.at(-1).id });
  await yuna.call('POST', `/cards/${step('자리 배치').id}/move`, { columnId: steps.at(-1).id });
  await junho.call('POST', `/cards/${step('노트북 준비').id}/move`, { columnId: steps[1].id });
}
const ownBoard = (await seoyeon.call('GET', '/boards')).find((b) => b.isPersonal).id;

// ---- The pictures.

const shots = {};
const missed = [];
const browser = await chromium.launch({ channel: 'chrome' });
const contextOf = async (who) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'ko-KR' });
  if (who) { const [name, value] = who.cookie().split('='); await context.addCookies([{ name, value, url: base }]); }
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  return page;
};
/** A PNG as WebP, by Chrome, which needs nothing else installed. */
let converter;
const webp = async (png) => {
  converter ??= await (await browser.newContext()).newPage();
  const base64 = await converter.evaluate(async ([data, quality]) => {
    const image = new Image();
    image.src = data;
    await image.decode();
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
    canvas.getContext('2d').drawImage(image, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality })).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, [`data:image/png;base64,${png.toString('base64')}`, QUALITY]);
  return Buffer.from(base64, 'base64');
};
const shoot = async (page, name, options = {}) => {
  await page.waitForTimeout(700);
  shots[name] = await webp(await page.screenshot(options));
  console.log('찍음', name);
};
/** A picture that could not be taken is left out of its page and told of, rather than stopping all the others. */
const take = async (name, who, steps) => {
  const page = await contextOf(who);
  try {
    await steps(page);
    await shoot(page, name);
  } catch (e) {
    missed.push(name);
    console.log('못 찍음', name, String(e.message ?? e).split('\n')[0]);
  } finally {
    await page.context().close();
  }
};
const openBoard = async (page, id, ready = '.column') => { await page.goto(`${base}/b/${id}`); await page.locator(ready).first().waitFor(); };
const boardMenu = async (page, item) => {
  await page.getByRole('button', { name: '보드 메뉴' }).first().click();
  if (item) await page.getByRole('menuitem', { name: item }).or(page.getByRole('button', { name: item })).first().click();
};
const account = async (page, tab) => {
  await openBoard(page, boardId);
  await page.getByRole('button', { name: '내 계정' }).click();
  await page.getByRole('button', { name: '계정 설정' }).click();
  await page.locator('dialog.account-dialog').waitFor();
  if (tab) await page.locator('dialog.account-dialog').getByRole('tab', { name: tab }).click();
};

// 1. 시작하기
await take('board', lead.call, (page) => openBoard(page, boardId));
{
  const page = await contextOf(lead.call);
  await openBoard(page, boardId);
  await shoot(page, 'topbar', { clip: { x: 0, y: 0, width: 1440, height: 56 } });
  await page.context().close();
}
await take('docs', lead.call, (page) => openBoard(page, wikiId, '.docs-tree'));
await take('account-profile', lead.call, (page) => account(page));
await take('account-look', lead.call, (page) => account(page, '화면'));
await take('account-sound', lead.call, (page) => account(page, '소리'));
await take('account-security', lead.call, (page) => account(page, '보안'));
await take('otp-setup', lead.call, async (page) => {
  await account(page, '보안');
  await page.locator('dialog.account-dialog').getByRole('button', { name: '설정하기' }).click();
  await page.locator('dialog.account-dialog .otp-qr').waitFor();
});
// The card as the one it was given to, who may change it.
await take('layout', seoyeon.call, async (page) => { await page.goto(`${base}/b/${boardId}/${hero.number}`); await page.locator('.card-panel').waitFor(); });
await take('login', null, async (page) => { await page.goto(`${base}/`); await page.getByRole('button', { name: '로그인', exact: true }).waitFor(); });

// 2. 보드
await take('board-list', lead.call, async (page) => { await openBoard(page, boardId); await page.locator('.picker-name').first().click(); await page.locator('.picker-search input').waitFor(); });
await take('board-menu', lead.call, async (page) => { await openBoard(page, boardId); await boardMenu(page); });
await take('board-share', lead.call, async (page) => { await openBoard(page, boardId); await boardMenu(page, '보드 공유'); await page.locator('dialog').last().waitFor(); });
await take('labels', seoyeon.call, async (page) => {
  await page.goto(`${base}/b/${boardId}/${hero.number}`);
  await page.locator('.card-panel').waitFor();
  await page.getByRole('button', { name: '라벨 추가' }).first().click();
});
await take('guide', lead.call, async (page) => { await page.goto(`${base}/b/${boardId}/guide`); await page.getByText('팀이 쓴 지침').first().waitFor(); });
await take('close-board', lead.call, async (page) => { await openBoard(page, boardId); await boardMenu(page, '보드 종료'); await page.getByRole('button', { name: '그대로 두고 종료' }).or(page.getByText('그대로 두고 종료')).first().waitFor(); });
await take('trash', lead.call, async (page) => { await openBoard(page, boardId); await boardMenu(page, '지운 카드'); await page.getByText('오래된 배너 문구 정리').waitFor(); });
await take('board-move', lead.call, async (page) => { await openBoard(page, boardId); await boardMenu(page, '다른 서버로 옮기기'); await page.locator('.board-move-dialog').waitFor(); });

// 3. 카드
await take('card-new', lead.call, async (page) => { await openBoard(page, boardId); await page.getByRole('button', { name: '작업 추가' }).click(); await page.locator('.card-panel').waitFor(); await page.keyboard.type('회원가입 화면 문구 점검'); });
await take('versions', seoyeon.call, async (page) => { await page.goto(`${base}/b/${boardId}/${hero.number}/versions`); await page.waitForTimeout(800); });

// 4. 내 일
await take('my-board', seoyeon.call, (page) => openBoard(page, ownBoard));
await take('given', lead.call, async (page) => { await page.goto(`${base}/b/${boardId}/given`); await page.waitForTimeout(800); });
await take('notices', lead.call, async (page) => { await openBoard(page, boardId); await page.locator('button.bell').first().click(); await page.locator('dialog.notice-dialog').waitFor(); });
await take('calendar', seoyeon.call, async (page) => { await openBoard(page, boardId); await page.getByRole('button', { name: '내 일정' }).click(); await page.waitForTimeout(1200); });

// 6. 업무 프로세스
await take('process', lead.call, async (page) => { await page.goto(`${base}/b/${processBoard}/process`); await page.locator('.column').first().waitFor(); await page.waitForTimeout(800); });
await take('template', lead.call, async (page) => { await page.goto(`${base}/templates/${template}`); await page.waitForTimeout(1500); });
// Last of these: the view chosen is kept with the account.
await take('gantt', lead.call, async (page) => {
  await page.goto(`${base}/b/${processBoard}/process`);
  await page.getByRole('button', { name: '일정', exact: true }).click();
  await page.waitForTimeout(1000);
});

// 7. 주간 보고
await take('report', lead.call, async (page) => { await page.goto(`${base}/b/${boardId}/report`); await page.getByRole('button', { name: '카드 표' }).click(); await page.waitForTimeout(800); });
await take('work-report', lead.call, async (page) => { await page.goto(`${base}/b/${boardId}/report`); await page.getByRole('button', { name: '주간업무' }).click(); await page.waitForTimeout(800); });

// 9. 찾기
await take('search', lead.call, async (page) => { await openBoard(page, boardId); await page.getByRole('button', { name: '검색' }).first().click(); await page.keyboard.type('배너'); await page.waitForTimeout(1200); });
await take('links', lead.call, async (page) => { await openBoard(page, boardId); await page.getByRole('button', { name: '즐겨찾기' }).first().click(); await page.waitForTimeout(500); });

// 10, 11. 관리
await take('team', lead.call, async (page) => { await openBoard(page, boardId); await page.getByRole('button', { name: '팀원' }).click(); await page.locator('dialog.team-dialog').waitFor(); });
const adminPanel = async (page, tab) => {
  await openBoard(page, boardId);
  await page.locator('button.bell[data-tip^="관리"], button[aria-label^="관리"]').first().click();
  await page.locator('dialog.batch-dialog').waitFor();
  if (tab) await page.locator('dialog.batch-dialog').getByRole('tab', { name: tab }).or(page.locator('dialog.batch-dialog').getByRole('button', { name: tab, exact: true })).first().click();
  await page.waitForTimeout(800);
};
await take('admin', admin, (page) => adminPanel(page));
// The data of this server lies in a folder for the moment; the picture shows where it would on a server.
await take('admin-backup', admin, async (page) => {
  await adminPanel(page, '백업');
  await page.evaluate((from) => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode()); ) if (n.nodeValue.includes(from)) n.nodeValue = n.nodeValue.replaceAll(from, '/srv/mira-task/data');
  }, data);
});

// 1. 시작하기, last: who joins now is shown the tutorial.
{
  const newcomer = await join_('한지우', 'jiwoo@example.com', undefined, lead.call, true);
  await take('tutorial', newcomer.call, async (page) => { await page.goto(`${base}/`); await page.locator('.tutorial-bar').waitFor(); await page.locator('.column').first().waitFor(); });
}
await browser.close();

// ---- Kept in the folder of the manual, in place of what was there.

const used = new Set();
for (const page of readManual(lang).pages) for (const m of page.body.matchAll(/\(shot:([\w-]+)\)/g)) used.add(m[1]);
mkdirSync(shotsDir, { recursive: true });
for (const f of readdirSync(shotsDir)) if (/\.(webp|png)$/.test(f) && !shots[f.replace(/\.\w+$/, '')] && !missed.includes(f.replace(/\.\w+$/, ''))) rmSync(join(shotsDir, f));
let size = 0;
for (const [name, bytes] of Object.entries(shots)) { writeFileSync(join(shotsDir, `${name}.webp`), bytes); size += bytes.length; }
console.log(`\n${shotsDir}: 그림 ${Object.keys(shots).length}개, ${(size / 1024 / 1024).toFixed(1)}MB`);
const unused = Object.keys(shots).filter((n) => !used.has(n));
if (unused.length) console.log('페이지에서 쓰지 않는 화면:', unused.join(', '));
const notTaken = [...used].filter((n) => !shots[n]);
if (notTaken.length) console.log('페이지에 있지만 찍지 못한 화면:', notTaken.join(', '));
process.exit(missed.length ? 1 : 0);
