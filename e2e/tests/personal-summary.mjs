import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const base = 'http://localhost:4555';
  const request = async (method, path, data) => {
    const response = await page.request.fetch(base + '/api' + path, { method, data, headers: { 'x-mira': '1' } });
    assert.ok(response.ok());
    return response.json();
  };
  await request('POST', '/setup', { name: '김서연', email: 'summary@example.com', password: 'password-1' });
  const boards = await request('GET', '/boards');
  const board = boards.find((item) => item.isPersonal);
  const detail = await request('GET', '/boards/' + board.id);
  const card = await request('POST', '/boards/' + board.id + '/cards', { columnId: detail.columns[0].id, title: '제출 준비' });
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const event = await request('POST', '/calendar/events', { title: '병원 예약', start: today, end: tomorrow });
  const later = new Date(Date.parse(today) + 2 * 86_400_000).toISOString().slice(0, 10);
  const text = '[개인 일정]\n' + today + '\n- 10:00 · 병원 예약\n- 14:00 · 개인 모임\n' + tomorrow + '\n- 종일 · 휴가\n' + later + '\n- 모레 일정은 숨겨야 함\n[작업 요약]\n제출 준비를 진행하셔야 합니다.\n- #' + card.number + ' 제출 준비: 초안을 작성하세요.';
  await request('PUT', '/boards/' + board.id + '/summaries/personal', { facts: 'seed', text });
  await page.goto(base + '/b/' + board.id);
  const overview = page.locator('.overview');
  await overview.getByRole('heading', { name: '내 작업 요약', exact: true }).waitFor();
  await overview.getByText('병원 예약', { exact: false }).waitFor();
  assert.equal(await overview.locator('.ai-summary').count(), 1);
  assert.equal(await overview.locator('.calendar-guidance-date').count(), 2);
  assert.equal(await overview.locator('.calendar-guidance-event').count(), 3);
  assert.equal(await overview.getByText('모레 일정은 숨겨야 함', { exact: false }).count(), 0);
  const headings = overview.locator('.summary-section-title');
  assert.deepEqual(await headings.allTextContents(), ['개인 일정', '작업 요약']);
  assert.deepEqual(await headings.evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize)), ['14.5px', '14.5px']);
  assert.equal(await overview.locator('.calendar-guidance-event').first().evaluate((el) => getComputedStyle(el).paddingLeft), '18px');
  await page.screenshot({ path: 'personal-summary-desktop.png' });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.screenshot({ path: 'personal-summary-mobile.png' });
  await page.setViewportSize({ width: 1280, height: 820 });
  await overview.locator('.ai-summary a').filter({ hasText: '#' + card.number }).first().click();
  await page.waitForURL(base + '/b/' + board.id + '/' + card.number);
  await request('DELETE', '/calendar/events/' + event.id);
  await page.goto(base + '/b/' + board.id);
  await overview.getByRole('heading', { name: '내 작업 요약', exact: true }).waitFor();
  await overview.locator('.ai-summary').waitFor();
  assert.equal(await overview.locator('.calendar-guidance').count(), 0);
  console.log('ok   통합 요약, 날짜·이벤트 들여쓰기, 동일한 소제목 크기, 작업 이동');
} finally {
  await browser.close();
}
