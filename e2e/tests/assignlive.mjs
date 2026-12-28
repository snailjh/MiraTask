import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// One gives a card to another: it shows at once on the other's screen, wherever they are looking, and leaves the one it was taken from.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const root = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const member = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const a = await root.newPage(), b = await member.newPage();
a.setDefaultTimeout(8000); b.setDefaultTimeout(8000);
const errs = []; for (const p of [a, b]) p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await b.screenshot({ path: `assignlive-fail-${failed}.png` }) } };
const req = async (ctx, method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json(); };
await req(root, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const invite = await req(root, 'POST', '/invites', { role: 'member' });
await req(member, 'POST', '/invites/' + invite.token, { name: '일반멤버', email: 'member@example.com', password: 'password-2' });
const id = (await req(root, 'POST', '/boards', { name: '팀 업무', isPublic: true })).id;
const memberId = (await req(member, 'GET', '/me')).user.id;
const today = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
const card = await req(root, 'POST', `/boards/${id}/cards`, { title: '넘겨줄 일', columnId: (await req(root, 'GET', `/boards/${id}`)).columns[0].id });
await req(root, 'PATCH', `/cards/${card.id}`, { dueDate: today });
const own = (await req(member, 'GET', '/boards')).find((x) => x.isPersonal).id;
const shown = (p) => p.locator('li.card', { has: p.locator('.card-title', { hasText: '넘겨줄 일' }) });
const assignee = () => a.locator('.card-panel').getByLabel('담당자', { exact: true });

await a.goto(`${base}/b/${id}/${card.number}`);
await assignee().waitFor();

await step('내 작업 보드에 바로 들어오고 빠짐', async () => {
  await b.goto(`${base}/b/${own}`);
  await b.locator('.board').first().waitFor();
  await b.waitForTimeout(500);
  assert.equal(await shown(b).count(), 0);
  await assignee().selectOption(String(memberId));
  await shown(b).waitFor({ timeout: 4000 });
  await assignee().selectOption('');
  await shown(b).waitFor({ state: 'detached', timeout: 4000 });
});

await step('팀 보드의 카드에 담당자가 바로 바뀜', async () => {
  await b.goto(`${base}/b/${id}`);
  await shown(b).waitFor();
  const before = await shown(b).innerHTML();
  await assignee().selectOption(String(memberId));
  await b.waitForFunction((html) => [...document.querySelectorAll('li.card')].find((e) => e.textContent.includes('넘겨줄 일'))?.innerHTML !== html, before, { timeout: 4000 });
  await assignee().selectOption('');
});

await step('열어 둔 카드의 담당자가 바로 바뀜', async () => {
  await b.goto(`${base}/b/${id}/${card.number}`);
  const theirs = b.locator('.card-panel').getByLabel('담당자', { exact: true });
  await theirs.waitFor();
  await assignee().selectOption(String(memberId));
  await b.waitForFunction(() => document.querySelector('.card-panel select[aria-label="담당자"]')?.value !== '', null, { timeout: 4000 });
  await assignee().selectOption('');
});

await step('열어 둔 내 일정에 바로 들어옴', async () => {
  await b.goto(`${base}/b/${own}`);
  await b.getByRole('button', { name: '내 일정' }).click();
  const calendar = b.getByRole('dialog', { name: '내 일정' });
  await calendar.waitFor();
  await b.waitForTimeout(500);
  assert.equal(await calendar.getByText('넘겨줄 일').count(), 0);
  await assignee().selectOption(String(memberId));
  await calendar.getByText('넘겨줄 일').first().waitFor({ timeout: 4000 });
  await assignee().selectOption('');
  await calendar.getByText('넘겨줄 일').first().waitFor({ state: 'detached', timeout: 4000 });
});

await step('알림이 바로 옴', async () => {
  await b.goto(`${base}/b/${own}`);
  await b.locator('.board').first().waitFor();
  await assignee().selectOption(String(memberId));
  await b.locator('[aria-label*="알림"] .badge, .notice-count, [aria-label*="알림"] [class*=count]').first().waitFor({ timeout: 4000 });
});

console.log(`단계 ${5 - failed}개 통과, ${failed}개 실패`); console.log('errors:', errs);
await browser.close();
process.exit(failed ? 1 : 0);
