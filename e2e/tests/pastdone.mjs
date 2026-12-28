import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
// A done column shows the cards done in the last two weeks; the older ones wait behind a button, and come when asked.
const base = 'http://localhost:4555', H = { 'x-mira': '1' }, D = process.env.E2E_DATA + '/';
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `pastdone-fail-${failed}.png` }) } };
const req = async (method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await req('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const id = (await req('POST', '/boards', { name: '오래 쓴 보드', isPublic: true })).id;
const columns = (await req('GET', `/boards/${id}`)).columns;
const done = columns.find((c) => c.isDone);
const cards = [];
for (const title of ['오늘 끝낸 일', '지난달 끝낸 일', '작년에 끝낸 일', '아직 하는 일', '옮겨 끝낼 일']) cards.push(await req('POST', `/boards/${id}/cards`, { title, columnId: columns[0].id }));
for (const c of cards.slice(0, 3)) await req('POST', `/cards/${c.id}/move`, { columnId: done.id });
// As if they had been done long ago.
const db = new DatabaseSync(D + readdirSync(D).find((f) => /\.db$/.test(f)));
db.prepare('UPDATE cards SET done_date = ? WHERE id = ?').run('2026-01-05', cards[1].id);
db.prepare('UPDATE cards SET done_date = NULL, updated_at = ? WHERE id = ?').run('2025-03-02T01:00:00.000Z', cards[2].id);
db.close();

const column = () => p.locator('section.column', { has: p.locator('.column-title', { hasText: '완료' }) });
const titles = async () => (await column().locator('.card-title').allInnerTexts()).map((x) => x.trim());
const more = () => column().locator('.column-past');

await step('완료 컬럼은 2주 안에 끝낸 카드만, 수는 전부', async () => {
  await p.goto(`${base}/b/${id}`);
  await column().locator('.card-title').first().waitFor();
  assert.deepEqual(await titles(), ['오늘 끝낸 일']);
  assert.equal(await column().locator('header .count').innerText(), '3');
  assert.equal(await more().innerText(), '2주보다 전에 완료한 카드 2개 보기');
  assert.equal(await more().getAttribute('aria-expanded'), 'false');
});

await step('누르면 지난 카드도, 다시 누르면 접힘', async () => {
  await more().click();
  assert.deepEqual((await titles()).sort(), ['오늘 끝낸 일', '지난달 끝낸 일', '작년에 끝낸 일'].sort());
  assert.equal(await more().innerText(), '2주보다 전에 완료한 카드 접기');
  await more().click();
  assert.deepEqual(await titles(), ['오늘 끝낸 일']);
});

await step('지난 카드를 열면 그 카드는 컬럼에 보임', async () => {
  await p.goto(`${base}/b/${id}/${cards[1].number}`);
  await p.locator('.card-panel').waitFor();
  await column().locator('.card-title', { hasText: '지난달 끝낸 일' }).waitFor();
  assert.equal(await more().innerText(), '2주보다 전에 완료한 카드 1개 보기', '열린 것은 숨은 수에서 빠짐');
});

await step('완료로 끌어 놓은 카드는 그대로 보임', async () => {
  await p.goto(`${base}/b/${id}`);
  const card = p.locator('li.card', { has: p.locator('.card-title', { hasText: '옮겨 끝낼 일' }) });
  await card.waitFor();
  const from = await card.boundingBox(), to = await column().locator('li.card').first().boundingBox();
  await p.mouse.move(from.x + 40, from.y + 20);
  await p.mouse.down();
  await p.mouse.move(from.x + 60, from.y + 30, { steps: 4 });
  await p.mouse.move(to.x + 40, to.y + to.height + 10, { steps: 12 });
  await p.mouse.up();
  await column().locator('.card-title', { hasText: '옮겨 끝낼 일' }).waitFor();
  await p.waitForTimeout(800); // after the new data has come
  assert.deepEqual((await titles()).sort(), ['오늘 끝낸 일', '옮겨 끝낼 일'].sort());
  assert.equal((await req('GET', `/boards/${id}`)).cards.find((c) => c.id === cards[4].id).columnId, done.id);
});

await step('다크 화면', async () => {
  await p.emulateMedia({ colorScheme: 'dark' });
  await p.screenshot({ path: 'pastdone.png' });
});

console.log('errors', errs);
await browser.close();
if (failed || errs.length) process.exitCode = 1;
