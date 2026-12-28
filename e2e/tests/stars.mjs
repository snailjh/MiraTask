import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Boards put among one's favorites by their star come first in the list of boards, under 즐겨찾기, and stay so.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
A.setDefaultTimeout(8000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `starsfail-${failed}.png` }) } };
const until = async (f, exp, tries = 60) => { let v; for (let i = 0; i < tries; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(v, exp); };
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok()); return res.json(); };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { id } = await api('POST', '/boards', { name: '데이터·성과관리실', isPublic: true });
await api('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true });
await api('POST', '/boards', { name: 'Mira Task 제작', isPublic: true });
const panel = A.locator('.picker .menu-panel');
/** The list as it reads: headings in brackets, then the boards, with ★ for a favorite. */
const list = () => panel.locator('li').evaluateAll((all) => all.map((li) => li.matches('.picker-group') ? `[${li.textContent}]` : li.querySelector('b > span').textContent + (li.querySelector('.picker-star[aria-pressed=true]') ? ' ★' : '')));
const open = async () => { await A.locator('.picker-name').click(); await panel.waitFor(); };

await step('별을 누르면 즐겨찾기 아래 맨 위로, 목록은 열린 채', async () => {
  await A.goto(`${base}/b/${id}`);
  await open();
  assert.deepEqual(await list(), ['내 작업', '[칸반 보드]', 'Mira Task 제작', '데이터·성과관리실', '[문서 보드]', '기술 문서']);
  const row = panel.locator('li', { hasText: '기술 문서' });
  await row.hover();
  await row.getByRole('button', { name: '기술 문서: 즐겨찾기에 넣기' }).click();
  await until(list, ['내 작업', '[즐겨찾기]', '기술 문서 ★', '[칸반 보드]', 'Mira Task 제작', '데이터·성과관리실']);
  await panel.locator('li', { hasText: '데이터·성과관리실' }).hover();
  await panel.getByRole('button', { name: '데이터·성과관리실: 즐겨찾기에 넣기' }).click();
  await until(list, ['내 작업', '[즐겨찾기]', '기술 문서 ★', '데이터·성과관리실 ★', '[칸반 보드]', 'Mira Task 제작']);
  await A.screenshot({ path: 'stars1.png', clip: { x: 0, y: 0, width: 600, height: 520 } });
});

await step('새로 열어도 그대로, 검색에서도', async () => {
  await A.reload();
  await open();
  await until(list, ['내 작업', '[즐겨찾기]', '기술 문서 ★', '데이터·성과관리실 ★', '[칸반 보드]', 'Mira Task 제작']);
  // A favorite's star shows without being pointed at, in its color; the others only when pointed at.
  await A.mouse.move(1000, 700);
  assert.deepEqual(await panel.locator('.picker-star').evaluateAll((all) => all.map((x) => getComputedStyle(x).opacity)), ['1', '1', '0']);
  assert.equal(await panel.locator('.picker-star[aria-pressed=true] svg').first().evaluate((x) => getComputedStyle(x).color), 'rgb(232, 163, 23)');
  await A.keyboard.type('기술');
  await until(list, ['[즐겨찾기]', '기술 문서 ★']);
  await A.keyboard.press('Enter');
  await until(() => A.locator('.picker-name').innerText(), '기술 문서');
});

await step('다시 누르면 제 종류로', async () => {
  await open();
  await panel.getByRole('button', { name: '기술 문서: 즐겨찾기에서 빼기' }).click();
  await until(list, ['내 작업', '[즐겨찾기]', '데이터·성과관리실 ★', '[칸반 보드]', 'Mira Task 제작', '[문서 보드]', '기술 문서']);
  assert.equal(await panel.locator('li', { hasText: '내 작업' }).locator('.picker-star').count(), 0, 'my own board has none');
});

assert.deepEqual(errs, []);
await b.close();
if (failed) process.exit(1);
