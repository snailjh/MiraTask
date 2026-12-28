import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Notices of the browser: chosen in 계정 설정, shown for a card given and a chat asked for while the page is not in
// front, opening what they are about when pressed, and not shown once turned off.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const root = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const member = await browser.newContext({ viewport: { width: 1400, height: 900 } });
// The browser's notices, kept to look at instead of shown.
await member.addInitScript(() => {
  window.__notices = [];
  window.Notification = class {
    static permission = 'default';
    static async requestPermission() { this.permission = 'granted'; return 'granted'; }
    constructor(title, options) { this.title = title; Object.assign(this, options); this.close = () => {}; window.__notices.push(this); }
  };
});
const a = await root.newPage(), b = await member.newPage();
a.setDefaultTimeout(8000); b.setDefaultTimeout(8000);
const errs = []; for (const p of [a, b]) p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await b.screenshot({ path: `desknotice-fail-${failed}.png` }) } };
const req = async (ctx, method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json(); };
await req(root, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const invite = await req(root, 'POST', '/invites', { role: 'member' });
await req(member, 'POST', '/invites/' + invite.token, { name: '일반멤버', email: 'member@example.com', password: 'password-2' });
const memberId = (await req(member, 'GET', '/me')).user.id;
const id = (await req(root, 'POST', '/boards', { name: '팀 업무', isPublic: true })).id;
const column = (await req(root, 'GET', `/boards/${id}`)).columns[0].id;
const notices = () => b.evaluate(() => window.__notices.map((n) => ({ title: n.title, body: n.body ?? '', tag: n.tag })));
const behind = (yes) => b.evaluate((yes) => { document.hasFocus = () => !yes; }, yes);

await a.goto(`${base}/b/${id}`);
await b.goto(`${base}/b/${id}`);
await b.locator('.board').waitFor();

await step('계정 설정에서 켜면 브라우저에 묻고 켜짐', async () => {
  await b.getByRole('button', { name: '내 계정' }).click();
  await b.getByRole('button', { name: '계정 설정' }).click();
  await b.getByRole('tab', { name: '화면' }).click();
  const group = b.getByRole('group', { name: '브라우저 알림' });
  await group.getByRole('button', { name: '켜기' }).click();
  assert.equal(await group.getByRole('button', { name: '켜기' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await b.evaluate(() => Notification.permission), 'granted');
  await b.screenshot({ path: 'desknotice-setting.png' });
  await b.keyboard.press('Escape');
});

await step('다른 창을 보는 동안 담당자로 지정되면 알림, 누르면 그 카드', async () => {
  await behind(true);
  const card = await req(root, 'POST', `/boards/${id}/cards`, { title: '넘겨줄 일', columnId: column });
  await req(root, 'PATCH', `/cards/${card.id}`, { assigneeId: memberId });
  await b.waitForFunction(() => window.__notices.length > 0);
  const [shown] = await notices();
  assert.equal(shown.title, '슈퍼관리자님이 담당자로 지정했습니다');
  assert.match(shown.body, /^#\d+ 넘겨줄 일/);
  await b.evaluate(() => window.__notices.at(-1).onclick());
  await b.waitForURL(new RegExp(`/b/${id}/${card.number}$`));
});

await step('대화 요청도 알림', async () => {
  const before = (await notices()).length;
  await req(root, 'POST', '/direct-chats', { userId: memberId });
  await b.waitForFunction((n) => window.__notices.length > n, before, { timeout: 20000 });
  assert.equal((await notices()).at(-1).title, '슈퍼관리자님이 대화를 요청했습니다.');
});

await step('앞에 보고 있을 때와, 끈 뒤에는 없음', async () => {
  await behind(false);
  const before = (await notices()).length;
  const one = await req(root, 'POST', `/boards/${id}/cards`, { title: '보고 있을 때', columnId: column });
  await req(root, 'PATCH', `/cards/${one.id}`, { assigneeId: memberId });
  await b.locator('.toasts', { hasText: '보고 있을 때' }).waitFor();
  assert.equal((await notices()).length, before, '토스트만');
  await b.getByRole('button', { name: '내 계정' }).click();
  await b.getByRole('button', { name: '계정 설정' }).click();
  await b.getByRole('tab', { name: '화면' }).click();
  await b.getByRole('group', { name: '브라우저 알림' }).getByRole('button', { name: '끄기' }).click();
  await b.keyboard.press('Escape');
  await behind(true);
  const two = await req(root, 'POST', `/boards/${id}/cards`, { title: '끈 뒤', columnId: column });
  await req(root, 'PATCH', `/cards/${two.id}`, { assigneeId: memberId });
  await b.locator('.toasts', { hasText: '끈 뒤' }).waitFor();
  assert.equal((await notices()).length, before);
});

console.log('errors', errs);
await browser.close();
if (failed) process.exitCode = 1;
