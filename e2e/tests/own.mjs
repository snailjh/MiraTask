// A card belongs to its assignee: others see it only to read, and talk about it in comments.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const errs = [];
const page = async () => {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ko-KR' });
  const P = await c.newPage();
  P.setDefaultTimeout(5000);
  P.on('console', (m) => m.type() === 'error' && !/403/.test(m.text()) && errs.push(m.text()));
  P.on('pageerror', (e) => errs.push('PAGE ' + e));
  return P;
};
const A = await page(), M = await page();
let n = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t); } catch (e) { console.log('FAIL', t, '\n   ', String(e.message).split('\n').slice(0, 8).join('\n    ')); await A.screenshot({ path: `tfail-${++n}.png` }); await M.screenshot({ path: `tfail-${++n}.png` }); } };
const until = async (f, exp, n = 40) => { let v; for (let i = 0; i < n; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 75)); } assert.deepEqual(v, exp); };
const call = (P) => ({
  post: async (u, d) => (await P.request.post(base + '/api' + u, { headers: H, data: d })).json(),
  get: async (u) => (await P.request.get(base + '/api' + u)).json(),
});
const a = call(A), m = call(M);
await a.post('/setup', { name: '김서연', email: 'a@example.com', password: 'password-1' });
const { token } = await a.post('/invites');
await m.post('/invites/' + token, { name: '박준호', email: 'b@example.com', password: 'password-2' });
const mateId = (await m.get('/me')).user.id;
// The first account is the 슈퍼관리자, who may do anything; these steps are about everyone else, so it steps down to 관리자.
{const r=A.request,inv=await (await r.post(base+'/api/invites',{headers:H})).json(),x=await b.newContext();await x.request.post(base+'/api/invites/'+inv.token,{headers:H,data:{name:'운영 담당',email:'boss@example.com',password:'password-9'}});const boss=(await (await x.request.get(base+'/api/me')).json()).user.id;await x.close();await r.patch(base+'/api/users/'+boss,{headers:H,data:{role:'super'}});await r.patch(base+'/api/users/1',{headers:H,data:{role:'admin'}})}
const { id: bid } = await a.post('/boards', { name: '웹사이트 개편', isPublic:true});
const { columns: [todo] } = await a.get('/boards/' + bid);
const doc = (t) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
const card = await a.post(`/boards/${bid}/cards`, { columnId: todo.id, title: '보고서', description: doc('3분기 실적을 정리한다') });
const d = M.locator('.card-panel');

await step('남의 카드는 읽기 전용', async () => {
  await M.goto(`${base}/b/${bid}/${card.number}`);
  await d.getByText('3분기 실적을 정리한다').waitFor();
  await d.getByText('담당자만 고칠 수 있습니다').waitFor();
  assert.equal(await d.getByLabel('카드 제목').getAttribute('readonly'), '');
  assert.equal(await d.locator('.tiptap').getAttribute('contenteditable'), 'false');
  assert.equal(await d.getByRole('toolbar', { name: '본문 서식' }).count(), 0);
  for (const label of ['상태', '담당자', '우선순위']) assert.ok(await d.getByLabel(label, { exact: true }).isDisabled(), label);
  assert.equal(await d.getByLabel('카드 메뉴').count(), 0);
  assert.equal(await d.getByLabel('하위 작업 추가').count(), 0);
  assert.equal(await d.getByLabel('라벨 추가').count(), 0);
  assert.equal(await d.getByLabel('파일 추가').count(), 0);
  assert.equal(await M.locator('li.card').getAttribute('aria-roledescription'), null, 'not to be dragged');
  await M.screenshot({ path: 'own1-read.png' });
});

await step('댓글은 누구나', async () => {
  await d.getByLabel('댓글', { exact: true }).fill('표도 넣어 주세요');
  await d.getByRole('button', { name: '등록' }).click();
  await d.locator('.comment-body').getByText('표도 넣어 주세요').waitFor();
});

await step('새 카드는 쓰는 동안 내 것, 닫으면 맡긴 사람의 것', async () => {
  await A.goto(`${base}/b/${bid}`);
  await A.locator('#add-card').click();
  await A.keyboard.type('발표 자료');
  await A.keyboard.press('Enter');
  const panel = A.locator('.card-panel');
  await until(() => /\/b\/\d+\/2$/.test(A.url()), true);
  await panel.getByLabel('담당자', { exact: true }).selectOption(String(mateId));
  await panel.locator('.tiptap').click();
  await A.keyboard.type('표지와 요약 두 장');
  await A.waitForTimeout(700);
  await A.keyboard.press('Escape');
  await A.keyboard.press('Escape');
  const made = async () => (await a.get('/boards/' + bid)).cards.find((c) => c.title === '발표 자료');
  await until(async () => (await made())?.assigneeId, mateId);
  const body = (await a.get('/cards/' + (await made()).id)).description;
  assert.match(JSON.stringify(body), /표지와 요약 두 장/);
  await A.goto(`${base}/b/${bid}/2`);
  await A.locator('.card-panel').getByText('담당자만 고칠 수 있습니다').waitFor();
  await M.goto(`${base}/b/${bid}/2`);
  await d.getByText('표지와 요약 두 장').waitFor();
  assert.equal(await d.locator('.tiptap').getAttribute('contenteditable'), 'true', 'theirs now');
  assert.equal(await d.getByText('담당자만 고칠 수 있습니다').count(), 0);
});

console.log('console errors:', errs);
await b.close();
