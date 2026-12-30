import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// 미라의 기억 in 내 계정 › 미라: what a member asked Mira is there for them, and nobody else; they turn it off, delete one
// talk, then all of them.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const root = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const member = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const b = await member.newPage();
b.setDefaultTimeout(8000);
const errs = []; b.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await b.screenshot({ path: `miramemoryfail-${failed}.png` }) } };
const req = async (ctx, method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return (res.headers()['content-type'] ?? '').includes('ndjson') ? res.text() : res.json(); };
await req(root, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const invite = await req(root, 'POST', '/invites', { role: 'member' });
await req(member, 'POST', '/invites/' + invite.token, { name: '일반멤버', email: 'member@example.com', password: 'password-2' });
const id = (await req(root, 'POST', '/boards', { name: '팀 업무', isPublic: true })).id;
await req(member, 'POST', `/boards/${id}/ask`, { question: '마감 지난 카드는?', screen: 'kanban' });
await req(member, 'POST', `/boards/${id}/ask`, { question: '급한 일은 뭐야?', screen: 'kanban' });
const tab = b.getByRole('tabpanel');
const open = async () => {
  await b.locator('.top-end').getByLabel('내 계정').click();
  await b.getByRole('button', { name: '계정 설정' }).click();
  await b.getByRole('tab', { name: '미라' }).click();
};

await step('남은 대화가 나에게 보이고, 관리자에게는 없음', async () => {
  await b.goto(base + `/b/${id}`);
  await open();
  await tab.getByText('남은 대화 2개').waitFor();
  assert.deepEqual(await tab.locator('.mira-talks strong').allInnerTexts(), ['급한 일은 뭐야?', '마감 지난 카드는?']);
  await tab.getByText('마감이 지난 카드는 하나입니다.').first().waitFor();
  assert.equal((await req(root, 'GET', '/mira/talks')).talks.length, 0);
  await b.waitForTimeout(150);
  await b.screenshot({ path: 'mm1-talks.png' });
});

await step('끄면 새 대화가 남지 않음', async () => {
  await tab.getByRole('button', { name: '끄기', exact: true }).click();
  await b.waitForTimeout(500);
  await req(member, 'POST', `/boards/${id}/ask`, { question: '진행 중인 일은?', screen: 'kanban' });
  assert.equal((await req(member, 'GET', '/mira/talks')).talks.length, 2);
  await tab.getByRole('button', { name: '켜기', exact: true }).click();
});

await step('하나 지우고, 모두 지우기', async () => {
  await tab.locator('.mira-talks li').first().getByRole('button', { name: '삭제' }).click();
  await tab.getByRole('button', { name: '정말 삭제' }).click();
  await tab.getByText('남은 대화 1개').waitFor();
  await req(member, 'POST', `/boards/${id}/ask`, { question: '이번 주 할 일은?', screen: 'kanban' });
  await b.keyboard.press('Escape');
  await open();
  await tab.getByText('남은 대화 2개').waitFor();
  await tab.getByRole('button', { name: '모두 삭제' }).click();
  await tab.getByRole('button', { name: '정말 모두 삭제' }).click();
  await b.getByText('남은 대화를 모두 지웠습니다.').waitFor();
  await tab.getByText('남은 대화가 없습니다.').waitFor();
});

await step('슈퍼관리자가 끄면 그렇다고 알림', async () => {
  await req(root, 'PATCH', '/ai/features', { memory: false });
  await b.reload();
  await open();
  await tab.getByText('슈퍼관리자가 미라의 기억을 꺼 두었습니다.', { exact: false }).waitFor();
  await b.screenshot({ path: 'mm2-off.png' });
});

assert.deepEqual(errs, []);
await browser.close();
console.log(failed ? `단계 ${failed}개 실패` : '모든 단계 통과');
process.exit(failed ? 1 : 0);
