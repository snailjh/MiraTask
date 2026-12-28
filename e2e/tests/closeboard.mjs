import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// A board closed once its work is over: read only, last in the list of boards, opened again by its owners; what is left goes on elsewhere if they say.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
A.setDefaultTimeout(8000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `closeboardfail-${failed}.png` }) } };
const until = async (f, exp, tries = 60) => { let v; for (let i = 0; i < tries; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(v, exp); };
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}`); return res.json(); };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { id } = await api('POST', '/boards', { name: '프로젝트 A', isPublic: true });
const { id: next } = await api('POST', '/boards', { name: '다음 분기', isPublic: true });
const columns = (await api('GET', `/boards/${id}`)).columns;
const me = (await api('GET', '/me')).user.id;
await api('POST', `/boards/${id}/cards`, { columnId: columns[0].id, title: '남은 일', assigneeId: me });
await api('POST', `/boards/${id}/cards`, { columnId: columns.find((k) => k.isDone).id, title: '끝난 일' });
const panel = A.locator('.picker .menu-panel');
const list = () => panel.locator('li').evaluateAll((all) => all.map((li) => li.matches('.picker-group') ? `[${li.textContent}]` : li.querySelector('b > span').textContent));
const openPicker = async () => { await A.locator('.picker-name').click(); await panel.waitFor(); };
const menu = async (name) => { await A.getByRole('button', { name: '보드 메뉴' }).click(); await A.getByRole('button', { name }).click(); };
const notice = A.locator('.board-closed');
const addCard = A.getByRole('button', { name: '작업 추가' });

await step('보드 메뉴 → 보드 종료: 남은 카드를 두고 종료하면 읽기만', async () => {
  await A.goto(`${base}/b/${id}`);
  await addCard.waitFor();
  await menu('보드 종료');
  const dialog = A.getByRole('dialog', { name: '보드 종료' });
  await dialog.getByText('끝나지 않은 카드 1장').waitFor();
  await A.screenshot({ path: 'closeboard1-dialog.png' });
  await dialog.getByRole('button', { name: '종료', exact: true }).click();
  await notice.waitFor();
  assert.match(await notice.innerText(), /종료된 보드입니다/);
  assert.equal(await addCard.count(), 0, 'nothing is added');
  await A.screenshot({ path: 'closeboard2-closed.png' });
});

await step('카드는 열어 읽기만, 댓글 칸도 없음', async () => {
  await A.locator('.card', { hasText: '남은 일' }).click();
  await A.getByText('종료된 보드라 읽기만 할 수 있습니다.').waitFor();
  assert.equal(await A.getByRole('textbox', { name: '댓글' }).count(), 0);
  await A.keyboard.press('Escape');
});

await step('보드 목록 맨 아래 종료된 보드', async () => {
  await openPicker();
  await until(list, ['내 작업', '[칸반 보드]', '다음 분기', '[종료된 보드]', '프로젝트 A']);
  assert.equal(await panel.locator('li[data-closed] .picker-star').count(), 0, 'no star for it');
  await A.keyboard.press('Escape');
});

await step('다시 열면 그대로', async () => {
  await notice.getByRole('button', { name: '다시 열기' }).click();
  await notice.waitFor({ state: 'detached' });
  await addCard.waitFor();
  await openPicker();
  await until(list, ['내 작업', '[칸반 보드]', '다음 분기', '프로젝트 A']);
  await A.keyboard.press('Escape');
});

await step('남은 카드를 다른 보드로 옮기고 종료', async () => {
  await menu('보드 종료');
  const dialog = A.getByRole('dialog', { name: '보드 종료' });
  await dialog.getByLabel('다른 보드로 옮기고 종료').check();
  assert.equal(await dialog.getByLabel('옮길 보드').inputValue(), String(next));
  await dialog.getByRole('button', { name: '옮기고 종료' }).click();
  await notice.waitFor();
  await until(() => A.locator('.card .card-title, .card h4, .card').allInnerTexts().then((t) => t.some((x) => x.includes('남은 일'))), false);
  await A.goto(`${base}/b/${next}`);
  await A.locator('.card', { hasText: '남은 일' }).waitFor();
});

assert.deepEqual(errs, []);
await b.close();
if (failed) process.exit(1);
