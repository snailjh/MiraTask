import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Paragraphs and headings stand left, in the middle or right, in the cells of a table too, and stay so.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1300, height: 860 } })).newPage();
A.setDefaultTimeout(8000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `alignfail-${failed}.png` }) } };
const until = async (f, exp, tries = 60) => { let v; for (let i = 0; i < tries; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(v, exp); };
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok()); return res.json(); };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { id: boardId } = await api('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true });
const columnId = (await api('GET', `/boards/${boardId}`)).columns[0].id;
const page = await api('POST', `/boards/${boardId}/cards`, { columnId, title: '정렬' });
const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const cell = (text) => ({ type: 'tableCell', content: [p(text)] });
await api('PATCH', `/cards/${page.id}`, { description: { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '제목' }] }, p('첫 문단'), { type: 'table', content: [{ type: 'tableRow', content: [cell('가'), cell('나'), cell('다')] }] }, p('끝')] } });
await A.goto(`${base}/b/${boardId}/${page.number}`);
const ed = A.locator('.body-editor .tiptap');
await ed.waitFor(); await A.waitForTimeout(600);
const tool = (name) => A.getByRole('button', { name, exact: true });
/** How each block stands, and each cell of the table. */
const aligns = () => ed.evaluate((e) => [...e.querySelectorAll(':scope > h2, :scope > p, td p')].map((x) => `${x.textContent}:${getComputedStyle(x).textAlign.replace('left', 'start')}`));
const saved = async () => {
  const walk = (n) => [...(n.attrs?.textAlign ? [`${n.content?.[0]?.text}:${n.attrs.textAlign}`] : []), ...(n.content ?? []).flatMap(walk)];
  return walk((await api('GET', `/cards/${page.id}`)).description);
};

await step('문단을 가운데로, 오른쪽으로, 다시 왼쪽으로', async () => {
  await ed.locator('p', { hasText: '첫 문단' }).click();
  assert.equal(await tool('왼쪽 정렬').getAttribute('aria-pressed'), 'true');
  await tool('가운데 정렬').click();
  await until(aligns, ['제목:start', '첫 문단:center', '가:start', '나:start', '다:start', '끝:start']);
  assert.equal(await tool('가운데 정렬').getAttribute('aria-pressed'), 'true');
  await tool('오른쪽 정렬').click();
  await until(aligns, ['제목:start', '첫 문단:right', '가:start', '나:start', '다:start', '끝:start']);
  await tool('왼쪽 정렬').click();
  await until(aligns, ['제목:start', '첫 문단:start', '가:start', '나:start', '다:start', '끝:start']);
});

await step('표에서 고른 칸들을 한 번에, 제목도', async () => {
  const [from, to] = await Promise.all([0, 1].map((i) => ed.locator('td').nth(i).boundingBox()));
  await A.mouse.move(from.x + 8, from.y + 8);
  await A.mouse.down();
  await A.mouse.move(to.x + to.width - 8, to.y + 8, { steps: 8 });
  await A.mouse.up();
  await tool('오른쪽 정렬').click();
  await until(aligns, ['제목:start', '첫 문단:start', '가:right', '나:right', '다:start', '끝:start']);
  await ed.locator('h2').click();
  await tool('가운데 정렬').click();
  await until(aligns, ['제목:center', '첫 문단:start', '가:right', '나:right', '다:start', '끝:start']);
  await A.screenshot({ path: 'align1.png' });
});

await step('바꾸자마자 새로 열어도 그대로, 저장도', async () => {
  // Reloaded at once after the change, before it would go on its own.
  await A.reload();
  await ed.waitFor();
  await until(aligns, ['제목:center', '첫 문단:start', '가:right', '나:right', '다:start', '끝:start']);
  await until(saved, ['제목:center', '가:right', '나:right']);
});

await step('한글에서 가운데로 쓴 글은 붙여도 가운데', async () => {
  await ed.locator('p', { hasText: '끝' }).click();
  await A.keyboard.press('End');
  await A.keyboard.press('Enter');
  await ed.evaluate((e) => {
    const dt = new DataTransfer();
    dt.setData('text/html', `<P CLASS=HStyle0 STYLE='text-align:center;'><SPAN>가운데 글</SPAN></P><P CLASS=HStyle0 STYLE='text-align:right;'><SPAN>오른쪽 글</SPAN></P>`);
    dt.setData('text/plain', '가운데 글\n오른쪽 글');
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await until(async () => (await aligns()).slice(-3), ['끝:start', '가운데 글:center', '오른쪽 글:right']);
});

assert.deepEqual(errs, []);
await b.close();
if (failed) process.exit(1);
