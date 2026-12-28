import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// An answer copied from ChatGPT keeps its pictures when pasted into a body: drawn in the page as <svg>, or carried in
// the copy, they are put among the card's files. Those on other sites are told of, and left out.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1400, height: 880 } })).newPage();
A.setDefaultTimeout(8000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `pastesvg-fail-${failed}.png` }) } };
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json(); };
const until = async (f, exp, n = 60) => { let v; for (let i = 0; i < n; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await A.waitForTimeout(100) } assert.deepEqual(v, exp) };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const me = (await api('GET', '/me')).user.id;
const { id: boardId } = await api('POST', '/boards', { name: '팀 업무', isPublic: true });
const columnId = (await api('GET', `/boards/${boardId}`)).columns[0].id;
const card = await api('POST', `/boards/${boardId}/cards`, { columnId, title: '붙여넣기', assigneeId: me });
await api('PATCH', `/cards/${card.id}`, { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '위' }] }] } });

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
// Even a site that lets its pictures be taken is out of reach: the page may not connect to other sites.
await A.route('https://pics.example/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(PNG, 'base64'), headers: { 'access-control-allow-origin': '*' } }));

await A.goto(`${base}/b/${boardId}/${card.number}`);
const ed = A.locator('.body-editor .tiptap');
await ed.waitFor(); await A.waitForTimeout(800);
const paste = async (html, text = '') => {
  await ed.locator('p').last().click();
  await A.keyboard.press('End');
  await ed.evaluate((e, [html, text]) => {
    const dt = new DataTransfer();
    dt.setData('text/html', html);
    dt.setData('text/plain', text);
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, [html, text]);
};
const files = async () => (await api('GET', `/cards/${card.id}`)).files.map((f) => f.name).sort();

await step('ChatGPT 답변의 SVG와 그림이 카드 파일로 들어옴, 못 가져온 것은 알림', async () => {
  await paste(`<meta charset="utf-8"><div class="markdown prose"><p>다음은 구조도입니다.</p>
<svg width="200" height="120" viewBox="0 0 200 120" xmlns="http://www.w3.org/2000/svg"><title>구조도</title><rect x="10" y="10" width="80" height="40" fill="currentColor"/><text x="20" y="80">웹 서버</text></svg>
<p>설명 끝 <button aria-label="복사"><svg width="16" height="16" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg></button></p>
<img src="data:image/png;base64,${PNG}" alt="점">
<img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='10'%3E%3Crect width='30' height='10'/%3E%3C/svg%3E" alt="선">
<img src="https://pics.example/ok.png" alt="">
<img src="https://pics.example/closed.png">
<img src="blob:https://chatgpt.com/0f1e2d">
<p>마지막 줄</p></div>`, '다음은 구조도입니다.\n설명 끝\n마지막 줄');
  await ed.getByText('마지막 줄').waitFor();
  await A.locator('.toasts').getByText('그림 3개는 원래 사이트에서 가져올 수 없어 빠졌습니다').waitFor();
  await until(() => ed.locator('img').evaluateAll((is) => is.map((i) => [i.alt, i.complete && i.naturalWidth > 0])), [['구조도.svg', true], ['점.png', true], ['선.svg', true]]);
  assert.deepEqual(await files(), ['구조도.svg', '선.svg', '점.png'], '버튼 아이콘과 다른 사이트의 그림은 올리지 않음');
  const svg = (await api('GET', `/cards/${card.id}`)).files.find((f) => f.name === '구조도.svg');
  const text = await (await A.request.get(`${base}/api/files/${svg.id}`)).text();
  assert.match(text, /^<svg[^>]*xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(text, /width="200"/);
  assert.equal(await ed.locator('img[alt="구조도.svg"]').evaluate((i) => i.naturalWidth), 200);
  const kids = await ed.evaluate((e) => [...e.children].map((c) => c.tagName === 'IMG' || c.querySelector('img') ? `[${c.querySelector('img')?.alt ?? c.alt}]` : c.textContent.trim()));
  assert.deepEqual(kids.filter(Boolean), ['위다음은 구조도입니다.', '[구조도.svg]', '설명 끝', '[점.png]', '[선.svg]', '마지막 줄'], JSON.stringify(kids));
  await A.waitForTimeout(1500);
  const saved = JSON.stringify((await api('GET', `/cards/${card.id}`)).description);
  assert.equal((saved.match(/"type":"image"/g) ?? []).length, 3, '저장됨');
  await A.screenshot({ path: 'pastesvg-1.png' });
});

await step('이 서버의 그림을 전체 주소로 붙여넣으면 다시 올리지 않고 그대로', async () => {
  const own = (await api('GET', `/cards/${card.id}`)).files.find((f) => f.name === '점.png');
  const n = await ed.locator('img').count();
  await paste(`<p>다시</p><img src="${base}/api/files/${own.id}" alt="점.png"><p>끝</p>`);
  await until(() => ed.locator('img').count(), n + 1);
  assert.equal((await files()).length, 3);
});

await step('그림이 없는 HTML은 예전처럼 바로 붙음', async () => {
  await paste('<p>그냥 글 <svg width="12" height="12" viewBox="0 0 24 24"><path d="M0 0"/></svg></p>');
  await ed.getByText('그냥 글').waitFor({ timeout: 1000 });
  assert.equal((await files()).length, 3);
});

console.log(`단계 ${3 - failed}개 통과, ${failed}개 실패`); console.log('errors:', errs);
await b.close();
process.exit(failed ? 1 : 0);
