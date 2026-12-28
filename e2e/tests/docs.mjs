import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// A board of documents, as a wiki: pages in a tree, made from a template, moved by dragging or from a menu, linked to.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' }); const errs = [];
const [ca, cb] = await Promise.all([0, 1].map(() => b.newContext({ viewport: { width: 1400, height: 880 } })));
const A = await ca.newPage(), B = await cb.newPage();
for (const p of [A, B]) { p.setDefaultTimeout(8000); p.on('pageerror', (e) => errs.push('PAGE ' + e.stack)); }
let n = 0; const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); for (const [k, p] of [['a', A], ['b', B]]) await p.screenshot({ path: `docsfail-${++n}${k}.png` }) } };
const api = async (page, method, path, data) => {
  const res = await page.request.fetch(base + '/api' + path, { method, data, headers: H });
  assert.ok(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`);
  return res.json();
};
const tree = (p) => p.getByRole('tree', { name: '페이지' });
const item = (p, name) => tree(p).getByRole('treeitem').filter({ has: p.getByRole('link', { name, exact: true }) });
const levels = async (p) => Object.fromEntries(await tree(p).getByRole('treeitem').evaluateAll((items) => items.map((i) => [i.querySelector('a').textContent, Number(i.getAttribute('aria-level'))])));
const title = (p) => p.getByRole('textbox', { name: '페이지 제목' });
/** Names the page that was just made, once it is open. */
const rename = async (p, name) => {
  await p.waitForFunction(() => document.querySelector('[aria-label="페이지 제목"]')?.value === '새 페이지');
  await title(p).fill(name);
  await title(p).press('Enter');
  await item(p, name).waitFor();
};

await api(A, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { token } = await api(A, 'POST', '/invites', {});
await api(B, 'POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });
await A.goto(base); await B.goto(base);
await A.locator('.topbar').waitFor();
let boardId;

await step('보드 선택 → 새 문서 보드: 이름을 넣으면 문서 보드 첫 화면', async () => {
  await A.locator('.picker-name').click();
  await A.getByRole('button', { name: '새 문서 보드' }).click();
  await A.getByLabel('문서 보드 이름').fill('개발 위키');
  await A.getByLabel('문서 보드 이름').press('Enter');
  await A.locator('.docs-home').getByRole('heading', { name: '개발 위키' }).waitFor();
  boardId = Number(A.url().match(/\/b\/(\d+)/)[1]);
  // A new board is private: the team works on this one.
  assert.equal((await api(A, 'GET', `/boards/${boardId}`)).board.isPublic, false);
  await api(A, 'PUT', `/boards/${boardId}/public`, { isPublic: true });
  // The tree starts at its narrowest, which is that of a new board of work, of three columns. Boards of work keep theirs apart.
  const width = () => A.locator('.docs-tree').evaluate((x) => Math.round(x.getBoundingClientRect().width));
  assert.equal(await width(), 586);
  await A.evaluate(() => localStorage.setItem('mira.split', '70'));
  await A.reload();
  await A.locator('.docs-home').waitFor();
  assert.equal(await width(), 586, 'not where boards of work were put');
  // Moved to the left, it goes no narrower than that.
  await A.locator('.splitter').focus();
  await A.keyboard.press('ArrowLeft');
  assert.equal(await width(), 586, 'no narrower');
  await A.keyboard.press('ArrowRight');
  assert.ok(await width() > 586, 'and wider again');
  await A.keyboard.press('Enter');
  await A.waitForFunction(() => Math.round(document.querySelector('.docs-tree').getBoundingClientRect().width) === 586); // Enter puts it back, sliding
  await A.getByText('아직 페이지가 없습니다. 기술 문서나 업무 문서 틀로 시작해 보세요.').waitFor();
  assert.equal(await A.locator('.columns').count(), 0, '칸반 컬럼 없음');
  await A.screenshot({ path: 'docs-home.png' });
});

await step('기술 문서 틀: 제목에 바로 입력, 본문은 개요·구성·설치·설정·사용법·변경 이력, 목차', async () => {
  await A.locator('.docs-home').getByRole('button', { name: /기술 문서/ }).click();
  await title(A).waitFor();
  assert.ok(await title(A).evaluate((e) => e === document.activeElement), '제목에 포커스');
  await rename(A, '설치 가이드');
  const headings = A.locator('.card-panel .tiptap h2');
  assert.deepEqual(await headings.allInnerTexts(), ['개요', '구성', '설치·설정', '사용법', '변경 이력']);
  const toc = A.getByRole('navigation', { name: '목차' });
  assert.deepEqual(await toc.getByRole('button').allInnerTexts(), ['개요', '구성', '설치·설정', '사용법', '변경 이력']);
  assert.equal(await A.locator('.card-panel .props').count(), 0, '상태·담당자·날짜 줄 없음');
  await A.locator('.page-facts').getByText('작성 슈퍼관리자').waitFor();
  await A.locator('.card-panel .tiptap p').first().click();
  await A.keyboard.type('Mira Task를 설치하는 방법입니다.');
  await A.locator('.page-facts').click(); // saves on leaving
  await A.locator('.page-facts').getByText(/마지막 수정 슈퍼관리자/).waitFor();
});

await step('트리의 +로 하위 페이지, 위치 표시(브레드크럼)', async () => {
  await item(A, '설치 가이드').hover();
  await item(A, '설치 가이드').getByRole('button', { name: '설치 가이드 아래에 페이지 추가' }).click();
  await title(A).waitFor();
  await rename(A, '백업 절차');
  const crumbs = A.getByRole('navigation', { name: '페이지 위치' });
  assert.deepEqual(await crumbs.getByRole('link').allInnerTexts(), ['개발 위키', '설치 가이드']);
  assert.deepEqual(await levels(A), { '설치 가이드': 1, '백업 절차': 2 });
  await A.getByRole('button', { name: '새 페이지', exact: true }).click();
  await A.getByRole('button', { name: /빈 페이지/ }).click();
  await title(A).waitFor();
  await rename(A, 'FAQ');
  assert.deepEqual(await levels(A), { '설치 가이드': 1, '백업 절차': 2, FAQ: 1 });
});

await step('끌어서 다른 페이지 안으로, 메뉴로 한 단계 위로', async () => {
  const target = item(A, '설치 가이드').locator('.page-row');
  const box = await target.boundingBox();
  await item(A, 'FAQ').dragTo(target, { targetPosition: { x: box.width / 2, y: box.height / 2 } });
  await A.waitForFunction(() => [...document.querySelectorAll('[role=treeitem]')].map((i) => i.querySelector('a').textContent + i.getAttribute('aria-level')).join() === '설치 가이드1,백업 절차2,FAQ2');
  await A.screenshot({ path: 'docs-tree.png' });
  const saved = await api(A, 'GET', `/boards/${boardId}`);
  const byTitle = Object.fromEntries(saved.cards.map((c) => [c.title, c]));
  assert.equal(byTitle.FAQ.pageParentId, byTitle['설치 가이드'].id, '서버에도');
  await item(A, 'FAQ').hover();
  await item(A, 'FAQ').getByRole('button', { name: 'FAQ 옮기기' }).click();
  await A.getByRole('button', { name: '한 단계 위로' }).click();
  await A.waitForFunction(() => [...document.querySelectorAll('[role=treeitem]')].map((i) => i.getAttribute('aria-level')).join() === '1,2,1');
});

await step('접고 펼치기: 새로고침해도 그대로', async () => {
  await item(A, '설치 가이드').getByRole('button', { name: '설치 가이드 접기' }).click();
  await item(A, '백업 절차').waitFor({ state: 'detached' });
  await A.goto(`${base}/b/${boardId}`);
  await item(A, 'FAQ').waitFor();
  assert.equal(await item(A, '백업 절차').count(), 0);
  await item(A, '설치 가이드').getByRole('button', { name: '설치 가이드 펼치기' }).click();
  await item(A, '백업 절차').waitFor();
});

await step('다른 페이지에서 링크하면 "이 페이지를 가리키는 문서"에', async () => {
  const { cards } = await api(A, 'GET', `/boards/${boardId}`);
  const [faq, backup] = ['FAQ', '백업 절차'].map((t) => cards.find((c) => c.title === t));
  await api(A, 'PATCH', `/cards/${faq.id}`, { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '백업은 여기', marks: [{ type: 'link', attrs: { href: `/b/${boardId}/${backup.number}` } }] }] }] } });
  await item(A, '백업 절차').getByRole('link').click();
  const back = A.getByRole('region', { name: '이 페이지를 가리키는 문서' });
  await back.getByRole('link', { name: 'FAQ' }).waitFor();
  await A.screenshot({ path: 'docs-page.png' });
});

await step('팀원: 남의 페이지도 고치지만 삭제 메뉴는 없음, 내 작업에 페이지 없음', async () => {
  await B.goto(`${base}/b/${boardId}`);
  await item(B, '설치 가이드').getByRole('link').click();
  await title(B).waitFor();
  assert.equal(await title(B).getAttribute('readonly'), null, '고칠 수 있음');
  assert.equal(await B.getByRole('button', { name: '페이지 메뉴' }).count(), 0, '만든 사람·오너만 삭제');
  const boards = await api(B, 'GET', '/boards');
  const own = boards.find((x) => x.isPersonal);
  assert.equal((await api(B, 'GET', `/boards/${own.id}`)).cards.length, 0);
  assert.match(boards.find((x) => x.id === boardId) && (await B.locator('.picker-name').innerText()), /개발 위키/);
});

await step('공통 띠: 버전 기록 탭, 트리 접기, 휴지통으로 끌어 삭제', async () => {
  const strip = A.locator('.strip');
  await item(A, 'FAQ').getByRole('link').click();
  await title(A).waitFor();
  await strip.getByRole('link', { name: '본문 버전 기록' }).click();
  await A.waitForURL(/\/versions$/);
  await strip.getByRole('link', { name: '본문 버전 기록' }).click();
  await A.waitForURL((u) => !u.pathname.endsWith('/versions'));
  await strip.getByRole('link', { name: '문서 홈' }).click();
  await A.locator('.docs-home').waitFor();
  // The tree is pushed away to the left, and comes back.
  await A.getByRole('button', { name: '페이지 트리 접기' }).click();
  await A.waitForFunction(() => document.querySelector('.workspace')?.dataset.pushed === 'left');
  await A.getByRole('button', { name: '페이지 트리 다시 펴기' }).click();
  await A.waitForFunction(() => !document.querySelector('.workspace')?.dataset.pushed);
  await strip.getByRole('button', { name: '새 페이지', exact: true }).click();
  await strip.getByRole('button', { name: /빈 페이지/ }).click();
  await rename(A, '임시');
  await item(A, '임시').dragTo(strip.locator('.trash'));
  const ask = A.getByRole('dialog', { name: '페이지 삭제' });
  await ask.getByText('임시').waitFor();
  await A.screenshot({ path: 'docs-trash.png' });
  await ask.getByRole('button', { name: '삭제', exact: true }).click();
  await item(A, '임시').waitFor({ state: 'detached' });
  await A.locator('.docs-home').waitFor();
});

await step('오너가 페이지 삭제: 하위 페이지는 그 자리로 올라감', async () => {
  await item(A, '설치 가이드').getByRole('link').click();
  await A.getByRole('button', { name: '페이지 메뉴' }).click();
  await A.getByText('하위 페이지 1개는 지우거나 옮기지 않고 한 단계 위로 올라갑니다.').waitFor();
  await A.getByRole('button', { name: '페이지 삭제' }).click();
  await A.getByRole('button', { name: '정말 삭제' }).click();
  await A.waitForFunction(() => [...document.querySelectorAll('[role=treeitem]')].map((i) => i.querySelector('a').textContent + i.getAttribute('aria-level')).join() === '백업 절차1,FAQ1');
  await A.locator('.docs-home').waitFor();
});

await b.close();
console.log('console errors:', JSON.stringify(errs));
