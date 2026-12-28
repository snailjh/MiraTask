import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// A deleted card waits in 보드 메뉴 › 지운 카드 for 30 days, and comes back from there with its subtasks and comments.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `restore-fail-${failed}.png` }) } };
const req = async (method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await req('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const id = (await req('POST', '/boards', { name: '되살릴 보드', isPublic: true })).id;
const [todo] = (await req('GET', `/boards/${id}`)).columns;
const parent = await req('POST', `/boards/${id}/cards`, { title: '부모 카드', columnId: todo.id });
await req('POST', `/boards/${id}/cards`, { title: '자식 카드', columnId: todo.id, parentId: parent.id });
await req('POST', `/cards/${parent.id}/comments`, { body: '남길 의견' });
const other = await req('POST', `/boards/${id}/cards`, { title: '버릴 카드', columnId: todo.id });
await req('DELETE', `/cards/${parent.id}`);
await req('DELETE', `/cards/${other.id}`);

const titles = async () => (await p.locator('section.column .card-title').allInnerTexts()).map((x) => x.trim()).sort();
const bin = p.locator('.trash-bin');
const row = (t) => bin.locator('li', { hasText: t });

await step('보드 메뉴 › 지운 카드에 지운 순서대로, 하위 작업 수와 함께', async () => {
  await p.goto(`${base}/b/${id}`);
  await p.locator('.board-title, .column').first().waitFor();
  await p.getByLabel('보드 메뉴', { exact: true }).click();
  await p.getByRole('button', { name: '지운 카드' }).click();
  await row('버릴 카드').waitFor();
  assert.deepEqual((await bin.locator('li strong').allInnerTexts()).map((x) => x.trim()), [`#${other.number} 버릴 카드`, `#${parent.number} 부모 카드`]);
  assert.match(await row('부모 카드').innerText(), /슈퍼관리자 · .* · 하위 작업 1개/);
  await p.screenshot({ path: 'restore-bin.png' });
});

await step('되살리면 하위 작업·댓글과 함께 보드로, 알림에서 그 카드로', async () => {
  await row('부모 카드').getByRole('button', { name: '되살리기' }).click();
  await p.locator('.toasts', { hasText: `#${parent.number} 카드를 되살렸습니다.` }).waitFor();
  await row('부모 카드').waitFor({ state: 'detached' });
  await p.locator('.card-title', { hasText: '부모 카드' }).waitFor();
  assert.deepEqual(await titles(), ['부모 카드']);
  assert.equal(await p.locator('.subtask-count').getAttribute('aria-label'), '하위 작업 1개 중 0개 완료');
  await p.locator('.toasts a, .toasts button', { hasText: '되살렸습니다' }).first().click().catch(() => p.goto(`${base}/b/${id}/${parent.number}`));
  await p.locator('.card-panel').waitFor();
  await p.locator('.card-panel', { hasText: '남길 의견' }).waitFor();
});

await step('영구 삭제는 한 번 더 묻고 지움', async () => {
  await p.goto(`${base}/b/${id}`);
  await p.locator('.card-title', { hasText: '부모 카드' }).waitFor();
  await p.getByLabel('보드 메뉴', { exact: true }).click();
  await p.getByRole('button', { name: '지운 카드' }).click();
  const remove = row('버릴 카드').getByRole('button', { name: '영구 삭제' });
  await remove.click();
  await row('버릴 카드').getByRole('button', { name: '영구 삭제' }).click();
  await bin.getByText('지운 카드가 없습니다.').waitFor();
  assert.deepEqual(await req('GET', `/boards/${id}/trash`), []);
});

assert.deepEqual(errs, []);
await browser.close();
if (failed) process.exit(1);
