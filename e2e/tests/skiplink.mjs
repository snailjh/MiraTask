import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// 본문 바로가기: the first Tab shows it, and Enter goes past the top bar to the first card.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `skiplink-fail-${failed}.png` }) } };
const req = async (method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await req('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const id = (await req('POST', '/boards', { name: '키보드 보드', isPublic: true })).id;
const [todo] = (await req('GET', `/boards/${id}`)).columns;
await req('POST', `/boards/${id}/cards`, { title: '첫 카드', columnId: todo.id });

await step('처음 Tab에 보이고, Enter면 첫 카드로', async () => {
  await p.goto(`${base}/b/${id}`);
  await p.locator('li.card').first().waitFor();
  const link = p.locator('.skip-link');
  const box = await link.boundingBox();
  assert.ok(!box || box.y + box.height <= 0, '처음엔 화면 밖');
  await p.keyboard.press('Tab');
  assert.equal(await p.evaluate(() => document.activeElement?.textContent), '본문 바로가기');
  assert.ok((await link.boundingBox()).y >= 0, 'Tab이 오면 보임');
  await p.screenshot({ path: 'skiplink.png' });
  await p.keyboard.press('Enter');
  assert.match(await p.evaluate(() => document.activeElement?.closest('li.card')?.textContent ?? ''), /첫 카드/);
  await p.keyboard.press('Enter');
  await p.locator('.card-panel').waitFor();
});

assert.deepEqual(errs, []);
await browser.close();
if (failed) process.exit(1);
