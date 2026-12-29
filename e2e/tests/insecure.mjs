import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// A server in the office, opened by its name in the network without HTTPS: the browser then has no crypto.randomUUID,
// no navigator.clipboard and no notices. Writing a page together, talking, and copying a link work all the same.
const base = 'http://mira.test:4555';
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP mira.test 127.0.0.1'] });
const [ca, cb] = await Promise.all([0, 1].map(() => browser.newContext({ viewport: { width: 1400, height: 880 }, locale: 'ko-KR' })));
const A = await ca.newPage(), B = await cb.newPage();
const errs = [];
for (const p of [A, B]) { p.setDefaultTimeout(10000); p.on('pageerror', (e) => errs.push(e.stack)); }
let failed = 0, n = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); for (const [k, p] of [['a', A], ['b', B]]) await p.screenshot({ path: `insecure-fail-${++n}${k}.png` }) } };
const until = async (f, exp, tries = 80) => { let v; for (let i = 0; i < tries; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(v, exp); };
/** From the page, as the browser keeps the login of mira.test, which another client would not resolve. */
const api = (p, method, path, data) => p.evaluate(async ([method, path, data]) => {
  const res = await fetch('/api' + path, { method, headers: { 'x-mira': '1', ...(data && { 'content-type': 'application/json' }) }, body: data && JSON.stringify(data) });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}, [method, path, data]);

await A.goto(base + '/');
await api(A, 'POST', '/setup', { name: '김서연', email: 'a@example.com', password: 'password-1' });
const { token } = await api(A, 'POST', '/invites', {});
await B.goto(base + '/');
await api(B, 'POST', '/invites/' + token, { name: '박준호', email: 'b@example.com', password: 'password-2' });
const { id: boardId } = await api(A, 'POST', '/boards', { name: '채팅 확인', isPublic: true });

await step('HTTPS가 아니라 브라우저에 그 기능들이 없음', async () => {
  assert.deepEqual(await A.evaluate(() => [isSecureContext, typeof crypto.randomUUID, typeof navigator.clipboard]), [false, 'undefined', 'undefined']);
});

await step('대화: 신청, 수락, 주고받기', async () => {
  await A.goto(`${base}/b/${boardId}`);
  await B.goto(`${base}/b/${boardId}`);
  await A.locator('.top-end').getByRole('button', { name: '팀원', exact: true }).click();
  const team = A.getByRole('dialog', { name: '팀원', exact: true });
  const them = team.locator('.avatar[role=button]').filter({ has: A.locator('.presence-mark[data-online]') });
  await them.first().dblclick();
  await team.waitFor({ state: 'detached' });
  const ad = A.locator('.direct-chat-dock'), bd = B.locator('.direct-chat-dock');
  await ad.getByText('상대방이 수락하면 대화할 수 있습니다.').waitFor();
  await B.locator('.strip-board').getByRole('button', { name: /^채팅/ }).click();
  await bd.locator('.direct-chat-list > button').filter({ hasText: '김서연' }).click();
  await bd.getByRole('button', { name: '수락', exact: true }).click();
  await ad.getByLabel('채팅 메시지').fill('같이 작업을 확인할까요?');
  await ad.getByRole('button', { name: '메시지 보내기' }).click();
  await bd.getByText('같이 작업을 확인할까요?', { exact: true }).waitFor();
  await bd.getByLabel('채팅 메시지').fill('네, 확인하겠습니다.');
  await bd.getByLabel('채팅 메시지').press('Enter');
  await ad.getByText('네, 확인하겠습니다.', { exact: true }).waitFor();
});

const { id: docsId } = await api(A, 'POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true });
const columnId = (await api(A, 'GET', `/boards/${docsId}`)).columns[0].id;
const page = await api(A, 'POST', `/boards/${docsId}/cards`, { columnId, title: '설치 안내' });
await api(A, 'PATCH', `/cards/${page.id}`, { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '설치 순서' }] }] } });
const body = (p) => p.locator('.body-editor .tiptap');
const text = (p) => body(p).evaluate((e) => { const c = e.cloneNode(true); c.querySelectorAll('.collaboration-carets__caret').forEach((x) => x.remove()); return c.innerText.trim(); });

await step('문서 페이지를 둘이 함께 씀', async () => {
  await A.goto(`${base}/b/${docsId}/${page.number}`);
  await until(() => text(A), '설치 순서');
  await B.goto(`${base}/b/${docsId}/${page.number}`);
  await until(() => text(B), '설치 순서');
  const line = body(A).locator('p').first();
  const box = await line.boundingBox();
  await line.click({ position: { x: box.width - 2, y: 8 } });
  await A.keyboard.press('End');
  await A.keyboard.type(' 1단계');
  await until(() => text(B), '설치 순서 1단계');
});

await step('페이지 링크 복사', async () => {
  await A.getByRole('button', { name: '페이지 링크 복사' }).click();
  await A.getByText('페이지 링크를 복사했습니다.').waitFor();
});

await step('브라우저 알림은 고를 수 없어 보이지 않음', async () => {
  await B.getByRole('button', { name: '내 계정' }).click();
  await B.getByRole('button', { name: '계정 설정' }).click();
  await B.getByRole('tab', { name: '화면' }).click();
  await B.getByRole('tabpanel').waitFor();
  assert.equal(await B.getByRole('group', { name: '브라우저 알림' }).count(), 0);
});

await step('페이지 오류 없음', async () => assert.deepEqual(errs, []));
await browser.close();
if (failed) { console.log(`${failed}개 실패`); process.exit(1); }
