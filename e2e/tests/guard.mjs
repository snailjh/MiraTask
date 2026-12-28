import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// A part of the page that cannot be shown says so in its place and the rest goes on; a page left open while a new
// version was put on the server is told to reload; and a part of an old version is not answered with the page.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `guard-fail-${failed}.png` }) } };
const req = async (method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await req('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const id = (await req('POST', '/boards', { name: '팀 업무', isPublic: true })).id;
const columns = (await req('GET', `/boards/${id}`)).columns;
const card = await req('POST', `/boards/${id}/cards`, { title: '고장 난 카드', columnId: columns[0].id });
const other = await req('POST', `/boards/${id}/cards`, { title: '멀쩡한 카드', columnId: columns[0].id });

await step('카드 패널이 깨지면 그 자리에만 알리고, 보드는 그대로', async () => {
  // The server answers with something the panel cannot read.
  await p.route(`${base}/api/cards/${card.id}`, (r) => r.request().method() === 'GET' ? r.fulfill({ json: {} }) : r.continue());
  await p.goto(`${base}/b/${id}/${card.number}`);
  const guard = p.locator('.guard.part');
  await guard.waitFor();
  assert.match(await guard.innerText(), /이 부분을 보여 주지 못했습니다/);
  assert.equal(await p.locator('li.card').count(), 2, '보드는 그대로');
  await p.screenshot({ path: 'guard-part.png' });
  // Another card opens as it should.
  await p.locator('li.card', { hasText: '멀쩡한 카드' }).click();
  await p.locator('.card-panel').waitFor();
  assert.equal(await guard.count(), 0);
  await p.unroute(`${base}/api/cards/${card.id}`);
  // What it read before is kept, so it fails again, till it is tried again with what the server says now.
  await p.locator('li.card', { hasText: '고장 난 카드' }).click();
  await guard.getByRole('button', { name: '다시 시도' }).click();
  await p.locator('.card-panel', { hasText: '댓글' }).waitFor();
  assert.equal(await guard.count(), 0, '다시 시도하면 열림');
  assert.ok(other);
});

await step('창이 깨지면 닫을 수 있고, 아래 화면은 그대로', async () => {
  await p.route(`${base}/api/calendar?**`, (r) => r.fulfill({ json: { broken: true } }));
  await p.getByRole('button', { name: '내 일정' }).click();
  const guard = p.locator('.guard.window');
  await guard.waitFor();
  assert.match(await guard.innerText(), /이 창을 보여 주지 못했습니다/);
  await guard.getByRole('button', { name: '닫기' }).click();
  assert.equal(await guard.count(), 0);
  assert.equal(await p.locator('li.card').count(), 2);
  await p.unroute(`${base}/api/calendar?**`);
});

await step('새 버전이 올라오면 다시 연결할 때 새로고침하라고 알림', async () => {
  await p.goto(`${base}/b/${id}`);
  await p.locator('li.card').first().waitFor();
  // The server now has a page with another main script.
  await p.route(`${base}/`, async (r) => {
    const res = await r.fetch();
    r.fulfill({ response: res, body: (await res.text()).replace(/assets\/index-[^"']+\.js/, 'assets/index-NEWER.js') });
  });
  assert.equal(await p.locator('.new-version').count(), 0, '처음에는 없음');
  // The tab is hidden and shown again, which connects to the server again.
  const shown = (hidden) => p.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await shown(true);
  await shown(false);
  const bar = p.locator('.new-version');
  await bar.waitFor();
  assert.match(await bar.innerText(), /새 버전이 나왔습니다/);
  await p.screenshot({ path: 'guard-version.png' });
  // Above a dialog that opens after it.
  await p.getByRole('button', { name: '도움말' }).click();
  await p.locator('dialog[open]').first().waitFor();
  await bar.getByRole('button', { name: '새로고침' }).click({ timeout: 3000 }).catch(() => {}); // the route still answers the old page...
  await p.unroute(`${base}/`);
  await p.waitForLoadState('load');
  await p.reload();
  await p.locator('li.card').first().waitFor();
  assert.equal(await p.locator('.new-version').count(), 0, '새로고침 뒤에는 없음');
});

await step('없는 옛 화면 파일은 404, 1년 캐시 없음', async () => {
  const res = await ctx.request.get(`${base}/assets/mermaid.core-OLD.js`);
  assert.equal(res.status(), 404);
  assert.doesNotMatch(res.headers()['cache-control'] ?? '', /immutable/);
  assert.match(res.headers()['content-type'] ?? '', /^text\/plain/);
  assert.equal((await ctx.request.get(`${base}/b/${id}`)).status(), 200, '화면 경로는 그대로 페이지');
});

console.log('errors', errs);
await browser.close();
if (failed) process.exitCode = 1;
