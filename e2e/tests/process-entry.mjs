import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.setDefaultTimeout(10000);
  const base = 'http://localhost:4555';
  const call = async (method, path, data) => {
    const response = await page.request.fetch(base + '/api' + path, { method, data, headers: { 'x-mira': '1' } });
    assert.ok(response.ok(), path);
    return response.json();
  };
  await call('POST', '/setup', { name: '김서연', email: 'a@example.com', password: 'password-1' });
  const { id } = await call('POST', '/boards', { name: '작업', isPublic: true });
  const template = await call('POST', '/processes', { name: '기존 승인 절차' });
  await call('PATCH', '/processes/' + template.id, { steps: [{ id: 1, title: '검토', days: 1, after: [], assigneeId: null, note: '' }] });
  await page.goto(base + '/b/' + id);
  assert.equal(await page.locator('.top-end').getByRole('link', { name: '프로세스 틀', exact: true }).count(), 0);
  await page.locator('.picker-name').click();
  assert.deepEqual(await page.locator('.picker-new > :is(button,a)').evaluateAll((all) => all.map((x) => x.getAttribute('aria-label'))), ['새 칸반 보드', '새 문서 보드', '새 프로세스']);
  await page.getByRole('combobox', { name: '보드 찾기' }).fill('일치하는 보드 없음');
  await page.screenshot({ path: 'process-entry-menu.png' });
  await page.getByRole('link', { name: '새 프로세스', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(base + '/templates');
  await page.getByRole('button', { name: '프로세스 만들기', exact: true }).waitFor();
  assert.ok(await page.getByRole('button', { name: '프로세스 만들기', exact: true }).isEnabled());
  await page.screenshot({ path: 'process-entry-desktop.png' });
  await page.setViewportSize({ width: 390, height: 800 });
  const start = page.getByRole('button', { name: '프로세스 만들기', exact: true });
  await start.scrollIntoViewIfNeeded();
  assert.ok(await start.isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: 'process-entry-mobile.png' });
  await page.setViewportSize({ width: 1280, height: 820 });
  assert.equal(await page.getByRole('button', { name: '새 틀 만들기', exact: true }).count(), 0);
  await page.getByRole('button', { name: '새 틀', exact: true }).click();
  await page.getByRole('textbox', { name: '틀 이름', exact: true }).fill('새 승인 절차');
  await page.getByRole('textbox', { name: '틀 이름', exact: true }).press('Enter');
  await page.waitForURL(/\/templates\/\d+$/);
  assert.notEqual(page.url(), base + '/templates/' + template.id);
  console.log('ok   보드 찾기 생성 메뉴 순서, 검색 중 진입, 키보드 이동, 모바일 기존 틀·새 틀 접근');
} finally { await browser.close(); }
