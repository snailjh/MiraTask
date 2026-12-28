import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Pages of a board of documents put among one's favorites, by the star in the tree or above the page, come first in the tree.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
A.setDefaultTimeout(8000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `pagestarsfail-${failed}.png` }) } };
const until = async (f, exp, tries = 60) => { let v; for (let i = 0; i < tries; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(v, exp); };
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok()); return res.json(); };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { id } = await api('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true });
const columnId = (await api('GET', `/boards/${id}`)).columns[0].id;
for (const title of ['설치 안내', '백업', '장애 대응']) await api('POST', `/boards/${id}/cards`, { columnId, title });
const favorites = A.locator('.page-favorites');
const starredNames = () => favorites.locator('a').allInnerTexts().catch(() => []);
const tree = A.getByRole('tree', { name: '페이지' });

await step('트리에서 별을 누르면 위쪽 즐겨찾기에', async () => {
  await A.goto(`${base}/b/${id}`);
  await tree.waitFor();
  assert.equal(await favorites.count(), 0, 'none yet, and no heading');
  const row = tree.getByRole('treeitem', { name: '백업' });
  await row.hover();
  await row.getByRole('button', { name: '백업: 즐겨찾기에 넣기' }).click();
  await until(starredNames, ['백업']);
  // Its star stays in the tree, yellow, without being pointed at.
  await A.mouse.move(1200, 700);
  assert.deepEqual(await tree.locator('.star').evaluateAll((all) => all.map((x) => getComputedStyle(x).opacity)), ['0', '1', '0']);
  assert.equal(await tree.locator('.star[aria-pressed=true] svg').evaluate((x) => getComputedStyle(x).color), 'rgb(232, 163, 23)');
});

await step('페이지 위의 별로도, 넣은 순서대로', async () => {
  await tree.getByRole('link', { name: '장애 대응' }).click();
  const header = A.getByRole('region', { name: '#3 장애 대응' }).getByRole('button', { name: '장애 대응: 즐겨찾기에 넣기' });
  await header.click();
  await until(starredNames, ['백업', '장애 대응']);
  assert.equal(await A.getByRole('button', { name: '장애 대응: 즐겨찾기에서 빼기' }).count(), 3, 'above the page, in the tree and among the favorites');
  await A.screenshot({ path: 'pagestars1.png', clip: { x: 0, y: 0, width: 900, height: 420 } });
});

await step('새로 열어도 그대로, 누르면 그 페이지로', async () => {
  await A.reload();
  await until(starredNames, ['백업', '장애 대응']);
  await favorites.getByRole('link', { name: '백업' }).click();
  await until(() => favorites.locator('[data-current] a').allInnerTexts(), ['백업']);
  await A.getByRole('region', { name: '#2 백업' }).waitFor();
});

await step('즐겨찾기에서 빼면 사라지고, 다 빼면 칸도', async () => {
  await favorites.getByRole('button', { name: '백업: 즐겨찾기에서 빼기' }).click();
  await until(starredNames, ['장애 대응']);
  await favorites.getByRole('button', { name: '장애 대응: 즐겨찾기에서 빼기' }).click();
  await until(() => favorites.count(), 0);
  await A.reload();
  await tree.waitFor();
  assert.equal(await favorites.count(), 0);
});

assert.deepEqual(errs, []);
await b.close();
if (failed) process.exit(1);
