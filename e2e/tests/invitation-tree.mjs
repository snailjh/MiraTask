import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = 'http://localhost:4555';
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ko-KR' });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const request = async (ctx, method, path, data) => {
  const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: { 'x-mira': '1' } });
  assert.ok(res.ok(), `${method} ${path}: ${res.status()}`);
  return res.json();
};
const req = (method, path, data) => request(context, method, path, data);
let joined = 0;
const join = async (name, role, inviter = context) => {
  const { token } = await request(inviter, 'POST', '/invites', { role });
  const ctx = await browser.newContext();
  await request(ctx, 'POST', '/invites/' + token, { name, email: `user${++joined}@example.com`, password: 'password-1' });
  return { ctx, user: (await request(ctx, 'GET', '/me')).user };
};
const parent = async (id) => (await req('GET', '/users')).find((u) => u.id === id).invitedBy;
const until = async (fn, expected) => {
  let value;
  for (let i = 0; i < 60; i++) {
    value = await fn();
    if (value === expected) return;
    await page.waitForTimeout(100);
  }
  assert.equal(value, expected);
};
try {
  await req('POST', '/setup', { name: '슈퍼관리자', email: 'super@example.com', password: 'password-1' });
  const a = await join('가팀장', 'admin');
  const b = await join('나팀장', 'admin');
  const member = await join('하위팀원', 'member', a.ctx);
  await page.goto(base);
  await page.getByLabel('팀원', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '팀원', exact: true });
  const tree = dialog;
  await tree.waitFor();
  const drag = async (id, target) => {
    const handle = tree.locator(`[data-user-id="${id}"] .invitation-handle`);
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    const dest = await target.boundingBox();
    assert.ok(box && dest);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2, { steps: 3 });
    await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 15 });
    await page.waitForTimeout(150);
    await page.mouse.up();
  };
  await drag(a.user.id, tree.locator(`[data-user-id="${b.user.id}"] th`));
  await until(() => parent(a.user.id), b.user.id);
  assert.equal(await parent(member.user.id), a.user.id);
  await until(() => tree.locator(`[data-user-id="${member.user.id}"] .who`).evaluate((el) => el.style.getPropertyValue('--depth')), '3');
  console.log('ok 관리자와 하위 팀원을 함께 드래그하여 이동');
  await drag(a.user.id, tree.locator('.invitation-root'));
  await until(() => parent(a.user.id), null);
  console.log('ok 최상위로 이동');
  await page.setViewportSize({ width: 390, height: 844 });
  await tree.scrollIntoViewIfNeeded();
  assert.ok(await tree.locator('.team-table').evaluate((el) => el.getBoundingClientRect().right <= document.documentElement.clientWidth));
  await dialog.screenshot({ path: 'invitation-tree-mobile.png' });
  console.log('ok 모바일 너비에 맞게 표시');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  const other = await b.ctx.newPage();
  await other.goto(base);
  await other.getByLabel('팀원', { exact: true }).click();
  assert.equal(await other.locator('.invitation-handle').count(), 0);
  assert.equal(await other.locator('.invitation-root').count(), 0);
  console.log('ok 서브관리자에게 이동 기능 숨김');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.topbar').getByRole('button', { name: '관리', exact: true }).click();
  const admin = page.getByRole('dialog', { name: '관리', exact: true });
  await admin.getByRole('tab', { name: '보안' }).click();
  assert.equal(await admin.locator('.invitation-root').count(), 0);
  assert.equal(await admin.getByText('초대 관계 관리', { exact: true }).count(), 0);
  console.log('ok 관리 창의 별도 팀원 목록 제거');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
