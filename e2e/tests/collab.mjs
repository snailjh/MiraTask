import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// A page of a board of documents written by two at once: both see each other's letters and cursor, nothing is lost,
// undo takes back only one's own, and the body saved is what they came to. The AI writes there too.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' }); const errs = [];
const [ca, cb] = await Promise.all([0, 1].map(() => b.newContext({ viewport: { width: 1400, height: 880 } })));
const A = await ca.newPage(), B = await cb.newPage();
for (const p of [A, B]) { p.setDefaultTimeout(8000); p.on('pageerror', (e) => errs.push('PAGE ' + e.stack)); }
let n = 0, failed = 0; const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); for (const [k, p] of [['a', A], ['b', B]]) await p.screenshot({ path: `collabfail-${++n}${k}.png` }) } };
const until = async (f, exp, tries = 80) => { let v; for (let i = 0; i < tries; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(exp)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(v, exp); };
const api = async (page, method, path, data) => {
  const res = await page.request.fetch(base + '/api' + path, { method, data, headers: H });
  assert.ok(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`);
  return res.json();
};
const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const body = (p) => p.locator('.body-editor .tiptap');
/** The text, without the names on the others' cursors. */
const text = (p) => body(p).evaluate((e) => { const c = e.cloneNode(true); c.querySelectorAll('.collaboration-carets__caret').forEach((x) => x.remove()); return c.innerText.trim(); });
/** Puts the cursor at the end of the first line, by pressing there. */
const atEnd = async (p) => { const line = body(p).locator('p').first(); const box = await line.boundingBox(); await line.click({ position: { x: box.width - 2, y: 8 } }); };

await api(A, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { token } = await api(A, 'POST', '/invites', {});
await api(B, 'POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });
// 팀원 has a picture, which their cursor shows; 슈퍼관리자 has none, and their initials stand there.
const face = Buffer.from('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAIKADAAQAAAABAAAAIAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAIAAgAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABAQEBAQEBgQEBgkGBgYJDAkJCQkMDwwMDAwMDxIPDw8PDw8SEhISEhISEhUVFRUVFRkZGRkZHBwcHBwcHBwcHP/bAEMBBAUFBwcHDAcHDB0UEBQdHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHf/dAAQAAv/aAAwDAQACEQMRAD8Awa3NN8Na9rCebp1lJLH/AH+FU/QsQD+FZVr5AuoTdZMPmL5mP7mRu/Svr22a2a3iazKm3Kjy9mNu3tjHGMV9fnucVMBGCpwu5X1e2h4OT5XDGOTnKyXRbnyxqXhnXtIj87ULKSKP+/wyj6lSQPxrCr7EuGt1t5GuyogCnzN+Nu3vnPGMV8h3f2c3c5tOIPMby8/3Mnb+lGRZxUx8ZqpCzjbVbajzjK4YNxdOV0+j3P/Q5L+1dM/5+ov++xWvp3jSfSV2adq/kIedgkBX/vk5FeD0V9tUxqqR5ZwTXnqfNQwvI+aE2n5HvGo+NbjVl8vUdX89OuwyAL/3yMD9KyP7V0z/AJ+ov++xXj1FFPGqnHlpwSXloE8LzvmnNt+Z/9k=', 'base64');
assert.ok((await B.request.fetch(base + '/api/me/image', { method: 'POST', data: face, headers: { ...H, 'content-type': 'image/jpeg' } })).ok());
const { id: boardId } = await api(A, 'POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true });
const columnId = (await api(A, 'GET', `/boards/${boardId}`)).columns[0].id;
const page = await api(A, 'POST', `/boards/${boardId}/cards`, { columnId, title: '설치 안내' });
await api(A, 'PATCH', `/cards/${page.id}`, { description: doc('설치 순서') });
const number = page.number;
const saved = async () => (await api(A, 'GET', `/cards/${page.id}`)).description?.content?.map((p) => p.content?.map((t) => t.text).join('') ?? '').join('\n');

await step('둘이 같은 페이지를 열면 같은 본문, 서로 함께 보는 중', async () => {
  await A.goto(`${base}/b/${boardId}/${number}`);
  await until(() => text(A), '설치 순서');
  await B.goto(`${base}/b/${boardId}/${number}`);
  await until(() => text(B), '설치 순서');
  assert.equal(await body(A).locator('p').count(), 1, 'the body is in once');
  await A.locator('.on-page-person[title="팀원"]').waitFor();
  await B.locator('.on-page-person[title="슈퍼관리자"]').waitFor();
  await A.screenshot({ path: 'collab1-open.png' });
});

await step('동시에 치면 두 사람 글이 모두 남고, 상대 커서가 보임', async () => {
  await atEnd(A);
  await body(B).locator('p').first().click({ position: { x: 1, y: 8 } });
  await Promise.all([A.keyboard.type(' 맥은 brew', { delay: 40 }), B.keyboard.type('중요: ', { delay: 40 })]);
  await until(() => text(A), '중요: 설치 순서 맥은 brew');
  await until(() => text(B), '중요: 설치 순서 맥은 brew');
  await A.locator('.caret-person[data-name="팀원"] img').waitFor();
  assert.equal(await B.locator('.caret-person[data-name="슈퍼관리자"]').innerText(), '슈퍼');
  // Above the line, with or without a picture.
  for (const [p, who] of [[A, '팀원'], [B, '슈퍼관리자']]) {
    const [face, line] = await Promise.all([p.locator(`.caret-person[data-name="${who}"]`).boundingBox(), p.locator('.collaboration-carets__caret').first().boundingBox()]);
    assert.ok(face.y + face.height <= line.y + 1, `${who}: above the cursor`);
  }
  // Pointed at, it tells whose it is.
  const face = B.locator('.caret-person[data-name="슈퍼관리자"]');
  const label = () => face.evaluate((x) => { const s = getComputedStyle(x, '::after'); return [s.content, s.opacity]; });
  assert.deepEqual(await label(), ['"슈퍼관리자"', '0']);
  await face.hover();
  await until(label, ['"슈퍼관리자"', '1']);
  await B.screenshot({ path: 'collab2-name.png' });
  await A.screenshot({ path: 'collab2-typing.png' });
});

await step('저장된 본문도 둘이 쓴 그대로', async () => {
  await until(saved, '중요: 설치 순서 맥은 brew');
});

await step('되돌리기는 내가 쓴 것만', async () => {
  await body(A).focus();
  await A.keyboard.press('ControlOrMeta+z');
  await until(() => text(A), '중요: 설치 순서');
  await until(() => text(B), '중요: 설치 순서');
});

await step('새로 열어도 그대로, 본문은 한 번만', async () => {
  await A.reload();
  await until(() => text(A), '중요: 설치 순서');
  assert.equal(await body(A).locator('p').count(), 1);
  await atEnd(B);
  await B.keyboard.type(' 끝', { delay: 30 });
  await until(() => text(A), '중요: 설치 순서 끝');
});

await step('다른 방법으로 본문을 바꾸면 열린 페이지가 그 본문에서 다시 시작', async () => {
  await api(A, 'PATCH', `/cards/${page.id}`, { description: doc('새로 정리한 순서') });
  await until(() => text(A), '새로 정리한 순서');
  await until(() => text(B), '새로 정리한 순서');
  await atEnd(B);
  await B.keyboard.type('!', { delay: 30 });
  await until(() => text(A), '새로 정리한 순서!');
  assert.equal(await body(A).locator('p').count(), 1);
});

const toasts = (p) => p.locator('.toasts').innerText().catch(() => '');

await step('AI 답을 쓰는 동안 상대가 같은 줄 앞에 써도 답은 제자리에, 되돌리기는 답만', async () => {
  await atEnd(A);
  await A.keyboard.press('Enter');
  await A.keyboard.type('@@ 여러문단 천천히', { delay: 20 });
  await A.keyboard.press('Enter');
  await A.locator('.ai-run').waitFor();
  await body(B).locator('p').nth(1).click({ position: { x: 1, y: 8 } });
  await B.keyboard.type('메모 ', { delay: 30 });
  await until(() => A.locator('.ai-run').count(), 0, 100);
  for (const p of [A, B]) await until(async () => { const t = await text(p); return [t.includes('첫 문단입니다'), t.includes('메모'), t.includes('@@')]; }, [true, true, false]);
  assert.doesNotMatch(await toasts(A), /멈췄습니다/);
  await A.screenshot({ path: 'collab3-ai.png' });
  await A.keyboard.press('ControlOrMeta+z');
  for (const p of [A, B]) await until(async () => { const t = await text(p); return [t.includes('첫 문단입니다'), t.includes('메모'), t.includes('@@ 여러문단 천천히')]; }, [false, true, true]);
});

await step('정리하는 중에 다른 사람이 본문을 고치면 정리를 멈추고 알려 줌', async () => {
  await api(A, 'PATCH', `/cards/${page.id}`, { description: doc('정리할 본문입니다 천천히') });
  await until(() => text(A), '정리할 본문입니다 천천히');
  await until(() => text(B), '정리할 본문입니다 천천히');
  await A.getByRole('button', { name: 'AI로 본문 정리' }).click();
  await A.locator('.ai-run').waitFor();
  await atEnd(B);
  await B.keyboard.type(' 추가', { delay: 30 });
  await A.locator('.toasts').getByText('정리를 멈췄습니다').waitFor();
  await until(() => A.locator('.ai-run').count(), 0);
  await until(() => text(A), '정리할 본문입니다 천천히 추가');
});

await step('버전에는 함께 쓴 사람이 모두 남음', async () => {
  await atEnd(A);
  await A.keyboard.type(' 끝', { delay: 30 });
  await until(() => text(B), '정리할 본문입니다 천천히 추가 끝');
  await until(async () => (await api(A, 'GET', `/cards/${page.id}/versions`))[0].writers.length > 0, true);
});

await step('표의 셀을 합치고 나누면 상대에게도 그대로, 고를 수 없을 땐 방법을 알려 줌', async () => {
  const cell = (text) => ({ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const row = (...texts) => ({ type: 'tableRow', content: texts.map(cell) });
  await api(A, 'PATCH', `/cards/${page.id}`, { description: { type: 'doc', content: [{ type: 'table', content: [row('가', '나'), row('다', '라')] }] } });
  const cells = (p) => body(p).locator('td').evaluateAll((all) => all.map((c) => {
    const copy = c.cloneNode(true);
    copy.querySelectorAll('.collaboration-carets__caret').forEach((x) => x.remove());
    return `${copy.textContent.trim()}:${c.colSpan}x${c.rowSpan}`;
  }));
  await until(() => cells(B), ['가:1x1', '나:1x1', '다:1x1', '라:1x1']);
  const merge = A.getByRole('button', { name: '셀 합치기' }), split = A.getByRole('button', { name: '셀 나누기' });
  await body(A).locator('td').first().click();
  assert.equal(await merge.getAttribute('aria-disabled'), 'true');
  assert.match(await merge.getAttribute('title'), /끌어서 고르세요/);
  await merge.click({ force: true }); // does nothing
  await until(() => cells(A), ['가:1x1', '나:1x1', '다:1x1', '라:1x1']);
  // Dragged across the first row: the two cells are one, with what both said.
  const [from, to] = await Promise.all([0, 1].map((i) => body(A).locator('td').nth(i).boundingBox()));
  await A.mouse.move(from.x + 8, from.y + 8);
  await A.mouse.down();
  await A.mouse.move(to.x + to.width - 8, to.y + 8, { steps: 8 });
  await A.mouse.up();
  assert.equal(await merge.getAttribute('aria-disabled'), null);
  await merge.click();
  for (const p of [A, B]) await until(async () => (await cells(p)), ['가나:2x1', '다:1x1', '라:1x1']);
  await A.screenshot({ path: 'collab4-merged.png' });
  await body(A).locator('td').first().click();
  assert.equal(await split.getAttribute('aria-disabled'), null);
  await split.click();
  for (const p of [A, B]) await until(async () => (await cells(p)), ['가나:1x1', ':1x1', '다:1x1', '라:1x1']);
});

assert.deepEqual(errs, []);
await b.close();
if (failed) process.exit(1);
