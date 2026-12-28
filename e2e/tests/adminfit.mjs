import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Every tab of the administration dialog fits its room, at a wide and a narrow desktop window, empty and with long
// text in every field: nothing is pushed past the edge or cut off, and the panel never scrolls sideways.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `adminfit-fail-${failed}.png` }) } };
const req = async (method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await req('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
await req('POST', '/boards', { name: '팀 업무', isPublic: true });

await p.goto(base);
await p.locator('.topbar').getByRole('button', { name: /^관리/ }).click();
const dialog = p.getByRole('dialog', { name: '관리' });
await dialog.getByRole('tab').first().waitFor();
const tabs = (await dialog.getByRole('tab').allInnerTexts()).map((t) => t.trim());
console.log('tabs:', tabs.join(', '));
const LONG = '아주긴글자'.repeat(40) + 'https://example.com/' + 'x'.repeat(300);

/** What sticks out of the panel: a control past its right edge, or the panel scrolling sideways. */
const outside = () => p.evaluate(() => {
  const panel = document.getElementById('admin-panel');
  const room = panel.getBoundingClientRect();
  const out = [];
  if (panel.scrollWidth > panel.clientWidth + 1) out.push(`옆으로 ${panel.scrollWidth - panel.clientWidth}px 넘침`);
  for (const el of panel.querySelectorAll('input, select, textarea, button, table, pre, .segments, label, p, h3')) {
    const at = el.getBoundingClientRect();
    if (!at.width || !el.checkVisibility()) continue;
    // Inside something that scrolls or hides on its own, such as a table that scrolls, it is that one's edge.
    let clip = el.parentElement, cut = false;
    while (clip && clip !== panel) { const o = getComputedStyle(clip).overflowX; if (o !== 'visible') { cut = true; break; } clip = clip.parentElement; }
    if (cut) continue;
    if (at.right > room.right + 1) out.push(`${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''}「${(el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 20)}」 +${Math.round(at.right - room.right)}px`);
  }
  return out;
});

for (const width of [1400, 1100]) {
  await p.setViewportSize({ width, height: 900 });
  for (const name of tabs) {
    await step(`${width}px · ${name}: 빈 화면과 긴 글 모두 칸 안에 들어감`, async () => {
      await dialog.getByRole('tab', { name, exact: true }).click();
      await p.waitForTimeout(700);
      // A form that opens by a button, such as a new notice, is looked at open.
      const write = dialog.getByRole('button', { name: '새 공지 쓰기' });
      if (await write.count() && await write.isEnabled()) { await write.click(); await p.waitForTimeout(200); }
      const empty = await outside();
      // Long text in every field that takes text, as someone might write; nothing is saved.
      const fields = dialog.locator('#admin-panel').locator('textarea:visible, input:visible:not([type]), input:visible[type=text], input:visible[type=url], input:visible[type=email], input:visible[type=search]');
      for (let i = 0; i < await fields.count(); i++) {
        const field = fields.nth(i);
        if (await field.isEditable()) await field.fill(LONG, { timeout: 2000 }).catch(() => {});
      }
      // And every choice turned on, such as a notice that runs as one line.
      const boxes = dialog.locator('#admin-panel input[type=checkbox]:visible');
      for (let i = 0; i < await boxes.count(); i++) await boxes.nth(i).check({ timeout: 2000 }).catch(() => {});
      await p.waitForTimeout(300);
      const long = await outside();
      await p.screenshot({ path: `adminfit-${width}-${tabs.indexOf(name) + 1}.png` });
      assert.deepEqual({ empty, long }, { empty: [], long: [] });
    });
  }
  // What was written is not kept: the dialog opens again empty.
  await p.keyboard.press('Escape');
  await p.reload();
  await p.locator('.topbar').getByRole('button', { name: /^관리/ }).click();
}

await step('관리 기록: 오래된 기록의 긴 날짜도 본문과 겹치지 않고, 시간 칸이 줄마다 같은 폭', async () => {
  const now = await req('GET', '/audit');
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  const me = (await req('GET', '/me')).user.id;
  const old = [[3, 'ai-enabled', 'off'], [40, 'feature', 'releaseNotice on'], [400, 'update', '0.2.16 → 0.2.17 auto']]
    .map(([days, action, detail], i) => ({ id: 1_000_000 + i, at: ago(days), actorId: i === 2 ? null : me, action, userId: null, detail }));
  await p.route(`${base}/api/audit`, (r) => r.fulfill({ json: [...now, ...old] }));
  await p.keyboard.press('Escape');
  await p.reload();
  await p.locator('.topbar').getByRole('button', { name: /^관리/ }).click();
  await dialog.getByRole('tab', { name: '보안과 기록', exact: true }).click();
  const rows = dialog.locator('.audit-log li');
  await rows.nth(now.length + old.length - 1).waitFor();
  assert.ok((await rows.last().locator('span').innerText()).length > 10, '본문이 보임');
  const at = await rows.evaluateAll((all) => all.map((li) => {
    const time = li.querySelector('time').getBoundingClientRect(), text = li.querySelector('span').getBoundingClientRect();
    return { time: li.querySelector('time').textContent, right: time.right, left: time.left, textLeft: text.left, clipped: li.querySelector('time').scrollWidth > li.querySelector('time').clientWidth + 1 };
  }));
  for (const r of at) assert.ok(r.right <= r.textLeft && !r.clipped, `겹침: ${JSON.stringify(r)}`);
  assert.equal(new Set(at.map((r) => Math.round(r.textLeft))).size, 1, `본문이 줄마다 같은 곳에서 시작: ${at.map((r) => Math.round(r.textLeft))}`);
  await dialog.locator('.audit-log li').last().scrollIntoViewIfNeeded();
  await p.screenshot({ path: 'adminfit-audit.png' });
  await p.unroute(`${base}/api/audit`);
});

console.log('console errors:', errs);
await browser.close();
process.exit(failed ? 1 : 0);
