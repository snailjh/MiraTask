import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// The page of what came of a board whose work is over: made in a board of documents, written by the AI from the board's record, with links to its cards.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1300, height: 820 } })).newPage();
A.setDefaultTimeout(10000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `resultpagefail-${failed}.png` }) } };
const until = async (f, exp, tries = 80) => { let v; for (let i = 0; i < tries; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(v, exp); };
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}`); return res.json(); };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
await api('PATCH', '/ai/feature', { enabled: true });
const { id } = await api('POST', '/boards', { name: '프로젝트 A', isPublic: true });
const { id: wiki } = await api('POST', '/boards', { name: '위키', kind: 'docs', isPublic: true });
const columns = (await api('GET', `/boards/${id}`)).columns;
const left = await api('POST', `/boards/${id}/cards`, { columnId: columns[0].id, title: '남은 일' });
const done = await api('POST', `/boards/${id}/cards`, { columnId: columns.find((k) => k.isDone).id, title: '로그인 고침' });
await api('POST', `/cards/${done.id}/comments`, { body: '토큰 만료를 30분으로 정했습니다' });
await api('POST', `/boards/${id}/close`, {});
const body = A.locator('.card-panel .tiptap');

await step('종료된 보드의 알림에서 결과 문서 만들기 → 문서 보드에 새 페이지', async () => {
  await A.goto(`${base}/b/${id}`);
  await A.locator('.board-closed').getByRole('button', { name: '결과 문서 만들기' }).click();
  const dialog = A.getByRole('dialog', { name: '결과 문서 만들기' });
  assert.equal(await dialog.getByLabel('문서 제목').inputValue(), '프로젝트 A 결과 정리');
  await dialog.getByLabel('문서 보드').selectOption(String(wiki));
  await A.screenshot({ path: 'resultpage1-dialog.png' });
  await dialog.getByRole('button', { name: '만들기' }).click();
  await A.waitForURL(new RegExp(`/b/${wiki}/1$`));
  await A.getByRole('treeitem').filter({ hasText: '프로젝트 A 결과 정리' }).waitFor();
});

await step('AI가 보드 기록으로 본문을 쓰고, 카드마다 링크', async () => {
  await A.getByText('결과 문서 초안을 썼습니다').waitFor();
  await until(() => body.locator('h2').allInnerTexts(), ['개요', '한 일', '남은 일']);
  const hrefs = await body.locator('a').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
  assert.deepEqual(hrefs, [`/b/${id}`, `/b/${id}/${done.number}`, `/b/${id}/${left.number}`]);
  await A.screenshot({ path: 'resultpage2-written.png' });
  // What the AI read: the cards, and what was said on them.
  const prompt = (await (await fetch('http://127.0.0.1:4666/log')).json()).map((e) => e.prompt).find((p) => p.includes('<record>'));
  assert.match(prompt, /완료 1장, 끝나지 않음 1장/);
  assert.match(prompt, /토큰 만료를 30분으로 정했습니다/);
});

await step('저장되어 다시 열어도 그대로', async () => {
  const page = (await api('GET', `/boards/${wiki}`)).cards[0];
  await until(async () => JSON.stringify((await api('GET', `/cards/${page.id}`)).description ?? '').includes('남은 일'), true);
  await A.reload();
  await until(() => body.locator('h2').allInnerTexts(), ['개요', '한 일', '남은 일']);
});

assert.deepEqual(errs, []);
await b.close();
if (failed) process.exit(1);
