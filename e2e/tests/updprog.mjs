import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// An update by the button, followed on the update screen as one progress bar, from the press of the button through the
// restart and the watched first minute; the bar asking to reload shows only once the new version holds, at the same
// time as the screen says it is done, and it can be pressed over the dialog open.
// The server's answers are made up here: the test server is no clone to update.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `updprog-fail-${failed}.png` }) } };
const req = async (method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await req('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });

/** What the made-up server is doing: before, putting in place at a step, restarting, watched, done. */
let phase = 'before';
const startedAt = new Date().toISOString();
let answeredAt = null;
const status = () => ({
  current: ['before', 'backup', 'build', 'restart', 'down'].includes(phase) ? '0.2.11' : '0.2.12',
  checks: true,
  latest: { version: '0.2.12', url: 'https://github.com/snailjh/MiraTask/releases/tag/v0.2.12', notes: '- Something new.', notesIn: { ko: '- 새로운 것.' }, publishedAt: startedAt },
  isNewer: ['before', 'backup', 'build', 'restart', 'down'].includes(phase),
  checkedAt: startedAt, failed: false, how: 'button', reason: null, shell: 'sh',
  applying: ['backup', 'build', 'restart'].includes(phase) ? { version: '0.2.12', step: phase, startedAt, error: null } : null,
  verifying: phase === 'starting' || phase === 'watched' ? { since: startedAt, answeredAt: phase === 'watched' ? answeredAt : null, seconds: 60 } : null,
  settings: { releaseNotice: false, autoUpdate: false, from: 3, to: 5 },
  lastUpdate: phase === 'done' ? { version: '0.2.12', from: '0.2.11', ok: true, restoredData: false, error: null, at: new Date().toISOString() } : null,
});
await p.route(`${base}/api/update`, async (r) => {
  if (phase === 'down') return r.fulfill({ status: 502, body: 'Bad Gateway' });
  if (r.request().method() === 'POST') { phase = 'backup'; return r.fulfill({ json: { ok: true } }); }
  // The choices are the real server's, saved by PATCH /api/update/settings.
  const real = await r.fetch().then((res) => res.json()).catch(() => ({}));
  return r.fulfill({ json: { ...status(), ...(real.settings && { settings: real.settings }) } });
});
await p.route(`${base}/api/health`, async (r) => {
  const res = await r.fetch();
  r.fulfill({ response: res, json: { ...(await res.json()), ...((phase === 'starting' || phase === 'watched') && { settling: true }) } });
});
// The new version's page names another main script.
const newPage = () => p.route(`${base}/`, async (r) => {
  const res = await r.fetch();
  r.fulfill({ response: res, body: (await res.text()).replace(/assets\/index-[^"']+\.js/, 'assets/index-NEWER.js') });
});
const reconnect = () => p.evaluate(() => {
  for (const hidden of [true, false]) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }
});

await p.goto(base);
await p.locator('.topbar').getByRole('button', { name: /^관리/ }).click();
const dialog = p.getByRole('dialog', { name: '관리' });
await dialog.getByRole('tab', { name: '업데이트' }).click();
const progress = dialog.locator('.update-progress');
const bar = dialog.getByRole('progressbar', { name: '업데이트 진행' });
const now = async () => (await dialog.locator('.update-steps [aria-current=step]').innerText()).replace(/\.+$/, '');
const filled = async () => Number(await bar.getAttribute('aria-valuenow'));
const reloadBar = p.locator('.new-version');

await step('업데이트 버튼을 누르면 진행 막대와 단계가 나오고, 단계마다 차오름', async () => {
  assert.equal(await progress.count(), 0, '누르기 전에는 없음');
  await dialog.getByRole('button', { name: '0.2.12(으)로 업데이트' }).click();
  await dialog.getByRole('button', { name: '업데이트 시작' }).click();
  await progress.waitFor();
  assert.equal(await now(), '백업');
  assert.deepEqual((await dialog.locator('.update-steps li').allInnerTexts()).map((t) => t.replace(/\.+$/, '')), ['백업', '새 버전 받기', '설치와 빌드', '다시 시작', '새 버전 확인', '완료']);
  assert.match(await progress.innerText(), /업데이트하고 있습니다.*지났습니다/s);
  const atBackup = await filled();
  phase = 'build';
  await p.waitForFunction(() => document.querySelector('.update-steps [aria-current=step]')?.textContent.replace(/\.+$/, '') === '설치와 빌드');
  assert.ok(await filled() > atBackup, '빌드에서 더 참');
  await p.screenshot({ path: 'updprog-build.png' });
});

await step('다시 시작하며 서버가 끊겨도 막대는 다시 시작 단계에 머묾', async () => {
  phase = 'restart';
  await p.waitForFunction(() => document.querySelector('.update-steps [aria-current=step]')?.textContent.replace(/\.+$/, '') === '다시 시작');
  phase = 'down';
  await p.waitForTimeout(5000);
  assert.equal(await now(), '다시 시작');
  assert.match(await progress.innerText(), /서버를 다시 시작하고 있습니다/);
  assert.equal(await dialog.locator('.form-error').count(), 0, '오류로 바뀌지 않음');
});

await step('새 버전이 켜지고 지켜보는 동안에는 남은 시간이 나오고, 새로고침 막대는 아직 안 뜸', async () => {
  await newPage();
  phase = 'starting';
  await p.waitForFunction(() => document.querySelector('.update-steps [aria-current=step]')?.textContent.replace(/\.+$/, '') === '새 버전 확인');
  assert.match(await progress.innerText(), /새 버전이 켜지고 있습니다/);
  answeredAt = new Date(Date.now() - 20_000).toISOString();
  phase = 'watched';
  await dialog.getByText(/지켜보고 있습니다\. \d+초 남았습니다/).waitFor();
  const first = await filled();
  assert.equal(await dialog.locator('.update-steps [aria-current=step] .dots').count(), 1, '지금 단계 뒤에 점점점');
  assert.equal(await dialog.locator('.update-bar > i').count(), 0, '막대에 움직이는 빛은 없음');
  await reconnect();
  // A part of the old page that is gone from the server waits for the same moment too.
  await p.evaluate(() => window.dispatchEvent(new Event('vite:preloadError')));
  await p.waitForTimeout(3500);
  assert.equal(await reloadBar.count(), 0, '지켜보는 동안에는 새로고침을 묻지 않음');
  assert.ok(await filled() > first, '지켜보는 동안에도 차오름');
  assert.ok(await filled() < 100);
  await p.screenshot({ path: 'updprog-watch.png' });
});

await step('통과하면 화면 문구와 위쪽 새로고침 막대가 함께 나오고, 화면 안에는 새로고침 버튼이 없음', async () => {
  phase = 'done';
  await reloadBar.waitFor();
  await dialog.getByText('0.2.12(으)로 업데이트를 마쳤습니다. 화면 위쪽의 새로고침을 누르면 새 버전의 화면을 씁니다.').waitFor();
  assert.equal(await filled(), 100);
  assert.equal(await progress.getAttribute('data-state'), 'done');
  assert.equal(await dialog.locator('.update-progress, .backup-note').getByRole('button', { name: '새로고침' }).count(), 0);
  assert.ok(await reloadBar.evaluate((el) => !!el.closest('dialog')), '열린 창 안에 붙음');
  await p.screenshot({ path: 'updprog-done.png' });
});

await step('관리 창이 열린 채로 위쪽 막대의 새로고침을 누를 수 있음', async () => {
  await p.unroute(`${base}/`);
  await p.evaluate(() => { window.notReloaded = true; });
  await reloadBar.getByRole('button', { name: '새로고침' }).click({ timeout: 3000 });
  await p.waitForFunction(() => !window.notReloaded);
  await p.locator('.topbar').waitFor();
});

await step('창이 닫히면 막대는 다시 화면에 붙음', async () => {
  await newPage();
  await reconnect();
  await reloadBar.waitFor();
  assert.equal(await reloadBar.evaluate((el) => !!el.closest('dialog')), false);
  await p.locator('.topbar').getByRole('button', { name: /^관리/ }).click();
  await dialog.waitFor();
  await p.waitForFunction(() => !!document.querySelector('.new-version')?.closest('dialog'));
  await dialog.getByRole('button', { name: '닫기' }).first().click();
  await p.waitForFunction(() => !document.querySelector('.new-version')?.closest('dialog') && document.querySelector('.new-version')?.matches(':popover-open'));
  await p.unroute(`${base}/`);
});

await step('업데이트 내용 공지와 자동 업데이트를 켜고 시간을 고르면 저장되고 감사 로그에 남음', async () => {
  await p.locator('.topbar').getByRole('button', { name: /^관리/ }).click();
  await dialog.getByRole('tab', { name: '업데이트' }).click();
  const choices = dialog.locator('.update-choices');
  await choices.getByRole('group', { name: '업데이트 내용 공지' }).getByRole('button', { name: '켜기' }).click();
  await choices.getByRole('group', { name: '업데이트 내용 공지' }).getByRole('button', { name: '켜기', pressed: true }).waitFor();
  await choices.getByRole('group', { name: '자동 업데이트' }).getByRole('button', { name: '켜기' }).click();
  await choices.getByRole('group', { name: '자동 업데이트' }).getByRole('button', { name: '켜기', pressed: true }).waitFor();
  await choices.getByLabel('시작 시각').selectOption('2');
  await p.waitForFunction(() => document.querySelector('[aria-label="시작 시각"]:not(:disabled)')?.value === '2');
  await choices.getByLabel('끝 시각').selectOption('6');
  await p.waitForFunction(() => document.querySelector('[aria-label="끝 시각"]:not(:disabled)')?.value === '6');
  assert.deepEqual((await req('GET', '/update')).settings, { releaseNotice: true, autoUpdate: true, from: 2, to: 6 });
  const said = (await req('GET', '/audit')).filter((e) => e.action === 'feature').map((e) => e.detail);
  assert.deepEqual(said.sort(), ['autoUpdate on 2-5', 'autoUpdate on 2-6', 'autoUpdate on 3-5', 'releaseNotice on']);
  await choices.scrollIntoViewIfNeeded();
  await p.screenshot({ path: 'updprog-choices.png' });
});

console.log('console errors:', errs);
await browser.close();
process.exit(failed ? 1 : 0);
