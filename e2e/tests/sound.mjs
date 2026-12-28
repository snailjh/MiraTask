import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// 계정 설정 → 소리: a bell for a request to talk and for a mention, chosen on this computer, not rung for what is
// turned off, and rung once for all the tabs of the browser. The sounds are counted, not heard: each bell is three
// oscillators of Web Audio.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const root = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const member = await browser.newContext({ viewport: { width: 1400, height: 900 } });
await member.addInitScript(() => {
  window.__oscillators = 0;
  const make = AudioContext.prototype.createOscillator;
  AudioContext.prototype.createOscillator = function () { window.__oscillators++; return make.call(this); };
});
const a = await root.newPage(), b = await member.newPage();
a.setDefaultTimeout(8000); b.setDefaultTimeout(8000);
const errs = []; for (const p of [a, b]) p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await b.screenshot({ path: `sound-fail-${failed}.png` }) } };
const req = async (ctx, method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json(); };
await req(root, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const invite = await req(root, 'POST', '/invites', { role: 'member' });
await req(member, 'POST', '/invites/' + invite.token, { name: '일반멤버', email: 'member@example.com', password: 'password-2' });
const memberId = (await req(member, 'GET', '/me')).user.id;
const id = (await req(root, 'POST', '/boards', { name: '팀 업무', isPublic: true })).id;
const column = (await req(root, 'GET', `/boards/${id}`)).columns[0].id;
const card = await req(root, 'POST', `/boards/${id}/cards`, { title: '확인할 일', columnId: column });
const bells = async (...pages) => (await Promise.all(pages.map((p) => p.evaluate(() => window.__oscillators)))).reduce((x, y) => x + y, 0) / 3;
const mention = (text) => req(root, 'POST', `/cards/${card.id}/comments`, { body: `@일반멤버 ${text}` });
/** Past the quiet time after a bell, in which what comes in rings no more. */
const pause = () => new Promise((r) => setTimeout(r, 1700));

await a.goto(`${base}/b/${id}`);
await b.goto(`${base}/b/${id}`);
await b.locator('.board').waitFor();

const openSounds = async () => {
  await b.getByRole('button', { name: '내 계정' }).click();
  await b.getByRole('button', { name: '계정 설정' }).click();
  await b.getByRole('tab', { name: '소리' }).click();
};

await step('개인 설정의 소리 탭: 대화 요청과 언급은 켜져 있고, 들어보기는 울림', async () => {
  await openSounds();
  const pressed = async (group, name) => b.getByRole('group', { name: group, exact: true }).getByRole('button', { name }).getAttribute('aria-pressed');
  assert.deepEqual([await pressed('대화 요청', '켜기'), await pressed('언급', '켜기'), await pressed('메시지', '끄기'), await pressed('벨 소리', '벨')], ['true', 'true', 'true', 'true']);
  await b.getByRole('button', { name: '들어보기' }).click();
  assert.equal(await bells(b), 1);
  await b.getByRole('dialog').screenshot({ path: 'sound-settings.png' });
  await b.keyboard.press('Escape');
});

await step('대화를 요청하면 울림', async () => {
  await pause();
  const before = await bells(b);
  await req(root, 'POST', '/direct-chats', { userId: memberId });
  await b.waitForFunction((n) => window.__oscillators / 3 > n, before, { timeout: 20000 });
  assert.equal(await bells(b), before + 1);
});

await step('댓글에서 언급하면 울림', async () => {
  await pause();
  const before = await bells(b);
  await mention('봐 주세요');
  await b.waitForFunction((n) => window.__oscillators / 3 > n, before);
  assert.equal(await bells(b), before + 1);
});

await step('언급을 끄면 알림은 와도 울리지 않음', async () => {
  await openSounds();
  await b.getByRole('group', { name: '언급', exact: true }).getByRole('button', { name: '끄기' }).click();
  await b.keyboard.press('Escape');
  await pause();
  const before = await bells(b);
  await mention('끈 뒤');
  await b.locator('.toasts', { hasText: '확인할 일' }).last().waitFor();
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await bells(b), before);
});

await step('탭을 둘 열어 두어도 한 번만 울림', async () => {
  await openSounds();
  await b.getByRole('group', { name: '언급', exact: true }).getByRole('button', { name: '켜기' }).click();
  await b.keyboard.press('Escape');
  const c = await member.newPage();
  await c.goto(`${base}/b/${id}`);
  await c.locator('.board').waitFor();
  await c.mouse.click(5, 5); // the browser lets a page make sound once it has been clicked
  await pause();
  const before = await bells(b, c);
  await mention('두 탭');
  await b.locator('.toasts', { hasText: '확인할 일' }).last().waitFor();
  await c.locator('.toasts', { hasText: '확인할 일' }).last().waitFor();
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await bells(b, c), before + 1);
});

console.log('errors', errs);
assert.deepEqual(errs, []);
await browser.close();
if (failed) process.exitCode = 1;
