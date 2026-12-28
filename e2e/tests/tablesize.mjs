import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// The line between two columns of a table in a body can be dragged to make a column wider or narrower, and the line
// under a row to make it taller or shorter; the size is kept, for whoever opens it next, on a card and on a page of a board of documents, which are written by many at once.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const A = await ctx.newPage();
A.setDefaultTimeout(8000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `tablesize-fail-${failed}.png` }) } };
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const cell = (text) => ({ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const table = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '위' }] }, { type: 'table', content: [['이름', '역할', '메모'], ['김서연', '디자인', '시안 검토'], ['박준호', '개발', '결제 오류']].map((r) => ({ type: 'tableRow', content: r.map(cell) })) }] };

/** Drags the line at the right of the first column by `by` pixels. */
const drag = async (ed, by) => {
  const at = await ed.locator('table tr').first().locator('td, th').first().boundingBox();
  const x = at.x + at.width - 1, y = at.y + at.height / 2;
  await A.mouse.move(x - 20, y);
  await A.mouse.move(x, y, { steps: 4 });
  await ed.locator('.column-resize-handle').first().waitFor();
  await A.screenshot({ path: 'tablesize-handle.png' });
  await A.mouse.down();
  await A.mouse.move(x + by / 2, y, { steps: 5 });
  await A.mouse.move(x + by, y, { steps: 5 });
  await A.mouse.up();
  await A.waitForTimeout(300);
  return at.width;
};
const firstWidth = (ed) => ed.locator('table tr').first().locator('td, th').first().evaluate((c) => Math.round(c.getBoundingClientRect().width));
const savedWidths = async (cardId) => {
  const doc = (await api('GET', `/cards/${cardId}`)).description;
  return doc.content.find((n) => n.type === 'table').content.map((r) => r.content[0].attrs?.colwidth?.[0] ?? null);
};
/** Drags the line under the first row by `by` pixels. */
const dragRow = async (ed, by) => {
  const at = await ed.locator('table tr').first().boundingBox();
  const x = at.x + 40, y = at.y + at.height - 1;
  await A.mouse.move(x, y - 20);
  await A.mouse.move(x, y, { steps: 4 });
  await ed.locator('tr.row-resize-active').waitFor();
  assert.equal(await ed.evaluate((e) => e.classList.contains('row-resize-cursor')), true, '위아래 화살표 커서');
  await A.screenshot({ path: 'tablesize-row-handle.png' });
  await A.mouse.down();
  await A.mouse.move(x, y + by / 2, { steps: 5 });
  await A.mouse.move(x, y + by, { steps: 5 });
  await A.mouse.up();
  await A.waitForTimeout(300);
  return at.height;
};
const firstHeight = (ed) => ed.locator('table tr').first().evaluate((r) => Math.round(r.getBoundingClientRect().height));
const savedHeight = async (cardId) => (await api('GET', `/cards/${cardId}`)).description.content.find((n) => n.type === 'table').content[0].attrs?.height ?? null;
const until = async (f) => { for (let i = 0; i < 50; i++) { const v = await f(); if (v) return v; await A.waitForTimeout(200); } return f(); };

for (const kind of ['kanban', 'docs']) {
  await step(`${kind === 'docs' ? '문서 보드 페이지' : '칸반 카드'}: 열 사이 선을 끌어 넓히고 좁히면 그 폭으로 저장되고 다시 열어도 그대로`, async () => {
    const { id: boardId } = await api('POST', '/boards', { name: kind === 'docs' ? '기술 문서' : '팀 업무', ...(kind === 'docs' && { kind: 'docs' }), isPublic: true });
    const columnId = (await api('GET', `/boards/${boardId}`)).columns[0].id;
    const card = await api('POST', `/boards/${boardId}/cards`, { columnId, title: '표 폭' });
    await api('PATCH', `/cards/${card.id}`, { description: table });
    await A.goto(`${base}/b/${boardId}/${card.number}`);
    const ed = A.locator('.body-editor .tiptap');
    await ed.locator('table').waitFor();
    await A.waitForTimeout(800);
    const before = await drag(ed, 140);
    const wider = await firstWidth(ed);
    assert.ok(wider >= before + 120, `넓어짐: ${before} → ${wider}`);
    const saved = await until(async () => { const w = await savedWidths(card.id); return w.every((v) => v && Math.abs(v - wider) <= 3) && w; });
    assert.ok(saved && saved.every((v) => Math.abs(v - wider) <= 3), `열마다 같은 폭으로 저장: ${JSON.stringify(saved)}`);
    await A.screenshot({ path: `tablesize-${kind}.png` });
    // Narrower again, then opened afresh.
    await drag(ed, -100);
    const narrower = await firstWidth(ed);
    assert.ok(narrower <= wider - 80, `좁아짐: ${wider} → ${narrower}`);
    await until(async () => (await savedWidths(card.id)).every((v) => v && Math.abs(v - narrower) <= 3));
    await A.reload();
    await ed.locator('table').waitFor();
    await A.waitForTimeout(800);
    assert.ok(Math.abs((await firstWidth(ed)) - narrower) <= 3, `다시 열어도 그 폭: ${await firstWidth(ed)} vs ${narrower}`);
  });

  await step(`${kind === 'docs' ? '문서 보드 페이지' : '칸반 카드'}: 행 아래 선을 끌어 높이고 낮추면 그 높이로 저장되고, 두 번 누르면 원래 높이`, async () => {
    const ed = A.locator('.body-editor .tiptap');
    const id = Number(A.url().split('/').pop());
    const card = (await api('GET', `/boards/${A.url().split('/').at(-2)}`)).cards.find((c) => c.number === id);
    const before = await dragRow(ed, 60);
    const taller = await firstHeight(ed);
    assert.ok(taller >= before + 50, `높아짐: ${before} → ${taller}`);
    const saved = await until(async () => { const h = await savedHeight(card.id); return h && Math.abs(h - taller) <= 3 && h; });
    assert.ok(saved, `행 높이로 저장: ${await savedHeight(card.id)} vs ${taller}`);
    await A.screenshot({ path: `tablesize-row-${kind}.png` });
    await dragRow(ed, -30);
    const lower = await firstHeight(ed);
    assert.ok(lower <= taller - 25 && lower > before, `낮아짐: ${taller} → ${lower}`);
    await until(async () => Math.abs((await savedHeight(card.id)) - lower) <= 3);
    await A.reload();
    await ed.locator('table').waitFor();
    await A.waitForTimeout(800);
    assert.ok(Math.abs((await firstHeight(ed)) - lower) <= 3, `다시 열어도 그 높이: ${await firstHeight(ed)} vs ${lower}`);
    // Not shorter than what the row holds.
    await dragRow(ed, -200);
    assert.ok(Math.abs((await firstHeight(ed)) - before) <= 2, `글자보다 낮아지지 않음: ${await firstHeight(ed)} vs ${before}`);
    // A double click on the line: the row's own height again.
    await dragRow(ed, 60);
    await until(async () => (await savedHeight(card.id)) > before + 40);
    const at = await ed.locator('table tr').first().boundingBox();
    await A.mouse.dblclick(at.x + 40, at.y + at.height - 1);
    assert.equal(await until(async () => (await savedHeight(card.id)) === null), true, '높이가 지워짐');
    assert.ok(Math.abs((await firstHeight(ed)) - before) <= 2, `원래 높이: ${await firstHeight(ed)} vs ${before}`);
  });
}

console.log('console errors:', errs);
await b.close();
process.exit(failed ? 1 : 0);
