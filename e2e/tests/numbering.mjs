import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractText, getDocumentProxy } from 'unpdf';

const base = 'http://localhost:4555';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  const post = async (path, data) => (await page.request.post(base + '/api' + path, { headers: { 'x-mira': '1' }, data })).json();
  await post('/setup', { name: '김서연', email: 'a@example.com', password: 'password-1' });
  const { id } = await post('/boards', { name: '번호 목록', isPublic:true});
  const { columns: [first] } = await (await page.request.get(base + '/api/boards/' + id)).json();
  const { number } = await post('/boards/' + id + '/cards', { columnId: first.id, title: '번호 입력' });
  await page.goto(base + '/b/' + id + '/' + number);
  const body = page.locator('.card-panel .tiptap[contenteditable=true]');
  await body.click();
  await page.keyboard.type('1. ');
  await page.keyboard.insertText('첫 항목');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('하위 항목');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('세부 항목');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('상세 항목');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.insertText('둘째 항목');
  assert.deepEqual(await body.locator(':scope > ol > li > p').allInnerTexts(), ['첫 항목', '둘째 항목']);
  const marker = (selector) => body.locator(selector).first().evaluate((li) => getComputedStyle(li, '::marker').content);
  assert.equal(await marker(':scope > ol > li'), 'normal');
  assert.equal(await marker(':scope > ol ol > li'), 'counter(list-item) ") "');
  assert.equal(await marker(':scope > ol ol ol > li'), '"(" counter(list-item) ") "');
  assert.equal(await marker(':scope > ol ol ol ol > li'), '"· "');
  await body.screenshot({ path: 'numbering.png' });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'PDF 내려받기' }).click(),
  ]);
  await download.saveAs('numbering.pdf');
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync('numbering.pdf')));
  const { text } = await extractText(pdf, { mergePages: true });
  assert.match(text, /1\.\s*첫 항목\s*1\)\s*하위 항목\s*\(1\)\s*세부 항목\s*·\s*상세 항목\s*2\.\s*둘째 항목/);
  console.log('ok   번호 목록의 들여쓰기와 본문 및 PDF의 단계별 표기 확인');
} finally {
  await browser.close();
}
