import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Who logs out sees the login screen at once, not an empty page while the page loads anew.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ko-KR' });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `logout-fail-${failed}.png` }) } };

await p.request.post(base + '/api/setup', { headers: H, data: { name: '김서연', email: 'a@example.com', password: 'password-1' } });
await step('로그아웃: 빈 화면 없이 바로 로그인 화면', async () => {
  await p.goto(base + '/');
  await p.locator('.shell').waitFor();
  // What the page shows from the click on, kept where the next page can read it.
  await p.evaluate(() => {
    const look = () => {
      const shown = document.querySelector('.shell') ? 'shell' : document.querySelector('.auth-card') ? 'login' : 'empty';
      const seen = sessionStorage.getItem('seen') ?? '';
      if (!seen.endsWith(shown)) sessionStorage.setItem('seen', seen ? `${seen},${shown}` : shown);
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true });
  });
  const started = Date.now();
  await p.locator('.top-end').getByLabel('내 계정').click();
  await p.getByRole('button', { name: '로그아웃' }).click();
  await p.locator('.auth-card').waitFor();
  await p.waitForLoadState('load');
  await p.locator('.auth-card').waitFor();
  const took = Date.now() - started;
  assert.equal(await p.evaluate(() => sessionStorage.getItem('seen')), 'shell,login', 'from the board straight to the login screen');
  assert.ok(took < 3000, `${took}ms`);
  assert.equal((await p.request.get(base + '/api/boards')).status(), 401, 'logged out');
});

console.log('errors', errs);
await browser.close();
process.exit(failed || errs.length ? 1 : 0);
