import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: 'chrome' });
let releaseFirst = () => {};
try {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  a.setDefaultTimeout(15000); b.setDefaultTimeout(15000);
  const base = 'http://localhost:4555';
  const call = async (page, method, path, data) => {
    const result = await page.request.fetch(base + '/api' + path, { method, data, headers: { 'x-mira': '1' } });
    assert.ok(result.ok(), path + ' ' + result.status());
    return result.json();
  };
  await call(a, 'POST', '/setup', { name: '김서연', email: 'a@example.com', password: 'password-1' });
  const { token } = await call(a, 'POST', '/invites');
  await call(b, 'POST', '/invites/' + token, { name: '박준호', email: 'b@example.com', password: 'password-2' });
  const start = await call(a, 'POST', '/boards', { name: '시작', isPublic: true });
  const older = await call(a, 'POST', '/boards', { name: '먼저 공유', isPublic: true });
  const newer = await call(a, 'POST', '/boards', { name: '나중 공유', isPublic: true });
  await a.goto(base + '/b/' + start.id);
  await b.goto(base + '/b/' + start.id);
  await a.waitForFunction(async () => (await (await fetch('/api/presence')).json()).online.length >= 2);
  const room = await call(a, 'POST', '/direct-chats', { userId: (await call(b, 'GET', '/me')).user.id });
  await call(b, 'POST', '/direct-chats/' + room.id + '/accept');
  const held = new Promise((resolve) => { releaseFirst = resolve; });
  await b.route('**/api/direct-chats/*/messages/*/page', async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    if (result.path === '/b/' + older.id) await held;
    await route.fulfill({ response });
  });
  const started = b.waitForRequest((request) => /\/messages\/[^/]+\/page$/.test(new URL(request.url()).pathname));
  const first = await call(a, 'POST', '/direct-chats/' + room.id + '/messages', { text: '먼저 공유', page: base + '/b/' + older.id });
  await started;
  await call(a, 'POST', '/direct-chats/' + room.id + '/messages', { text: '나중 공유', page: base + '/b/' + newer.id });
  await b.waitForURL(base + '/b/' + newer.id);
  const late = b.waitForResponse((response) => response.url().endsWith('/messages/' + first.id + '/page'));
  releaseFirst();
  await (await late).finished();
  await b.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(b.url(), base + '/b/' + newer.id, '늦게 끝난 이전 요청은 최신 공유 페이지를 덮어쓰지 않습니다.');
  console.log('ok   권한 확인 응답 순서가 바뀌어도 마지막 공유 페이지 유지');
} finally {
  releaseFirst();
  await browser.close();
}
