import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { holidaysOf } from '../../shared/holidays.ts';
// A server set up in English starts without what is made for Korea; the 슈퍼관리자 turns it on under Admin → Features,
// and chooses the language of what the AI writes for the whole team.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' }); const errs = [];
const c = await b.newContext({ viewport: { width: 1280, height: 850 }, locale: 'en-US' }); const A = await c.newPage(); A.setDefaultTimeout(6000);
A.on('pageerror', (e) => errs.push('PAGE ' + e.stack)); A.on('console', (m) => m.type() === 'error' && !/status of 40[14]/.test(m.text()) && errs.push(m.text()));
let n = 0; const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `ftfail-${++n}.png` }) } };
const api = async (method, path, data) => (await A.request.fetch(base + '/api' + path, { method, data, headers: H })).json();
/** The days of the month shown that the calendar marks as holidays, and those that Korea has. */
const marked = async () => {
  await A.locator('.schedule-day').first().waitFor();
  const cells = await A.locator('.schedule-day').evaluateAll((els) => els.map((e) => [e.getAttribute('aria-label').slice(0, 10), e.hasAttribute('data-holiday')]));
  return { shown: cells.filter(([, h]) => h).map(([d]) => d), korean: cells.map(([d]) => d).filter((d) => holidaysOf(Number(d.slice(0, 4))).has(d)) };
};

await step('영어로 처음 설정: 한국 기능은 꺼진 채, 팀 언어는 영어', async () => {
  await A.goto(base);
  await A.locator('input[name=name]').fill('Alex Kim');
  await A.locator('input[name=email]').fill('alex@example.com');
  await A.locator('input[name=password]').fill('password-1');
  await A.locator('form button.primary').click();
  await A.locator('.topbar').waitFor();
  assert.deepEqual((await api('GET', '/me')).features, { workReport: false, koreanHolidays: false, naverCalendar: false, googleCalendar: true, icloudCalendar: true });
  assert.equal((await api('GET', '/ai/server')).language, 'en');
});

await step('캘린더: 한국 공휴일 없음, 네이버 없음', async () => {
  await A.goto(base + '/calendar');
  assert.deepEqual((await marked()).shown, []);
  await A.getByRole('button', { name: /sync/i }).first().click();
  const sources = await A.getByLabel('Calendar service').locator('option').allInnerTexts();
  assert.deepEqual(sources, ['Google', 'iCloud']);
  await A.keyboard.press('Escape');
});

await step('관리 → 기능에서 한국 공휴일을, 캘린더 동기화에서 네이버를 켬', async () => {
  await A.goto(base);
  await A.locator('.topbar').getByRole('button', { name: /^Administration/ }).click();
  const d = A.getByRole('dialog', { name: 'Administration' });
  await d.getByRole('tab', { name: 'Features' }).click();
  await d.getByRole('group', { name: 'Korean public holidays' }).getByRole('button', { name: 'On' }).click();
  await A.waitForTimeout(300);
  assert.equal(await d.getByRole('group', { name: 'Korean public holidays' }).getByRole('button', { name: 'On' }).getAttribute('aria-pressed'), 'true');
  await d.screenshot({ path: 'ft1-features.png' });
  // The calendar services are in their own tab, with how often they sync.
  await d.getByRole('tab', { name: 'Calendar sync' }).click();
  await d.getByRole('group', { name: 'Naver Calendar' }).getByRole('button', { name: 'On' }).click();
  await A.waitForTimeout(300);
  await d.getByRole('tab',{name:'AI settings',exact:true}).click();
  const language = d.getByLabel('Language of what the team reads together');
  assert.equal(await language.inputValue(), 'en');
  await language.selectOption('ko');
  await A.waitForTimeout(300);
  assert.equal((await api('GET', '/ai/server')).language, 'ko');
  await d.screenshot({ path: 'ft2-language.png' });
  await A.keyboard.press('Escape');
  assert.deepEqual((await api('GET', '/me')).features, { workReport: false, koreanHolidays: true, naverCalendar: true, googleCalendar: true, icloudCalendar: true });
});

await step('캘린더에 한국 공휴일과 네이버가 나옴', async () => {
  await A.goto(base + '/calendar');
  const { shown, korean } = await marked();
  assert.deepEqual(shown, korean);
  await A.getByRole('button', { name: /sync/i }).first().click();
  assert.deepEqual(await A.getByLabel('Calendar service').locator('option').allInnerTexts(), ['Naver', 'Google', 'iCloud']);
  await A.keyboard.press('Escape');
});

await step('관리 → 캘린더 동기화에서 구글을 끄면 동기화 목록에서 빠지고, 모두 끄면 안내가 나옴', async () => {
  await A.goto(base);
  await A.locator('.topbar').getByRole('button', { name: /^Administration/ }).click();
  const d = A.getByRole('dialog', { name: 'Administration' });
  await d.getByRole('tab', { name: 'Calendar sync' }).click();
  await d.getByRole('group', { name: 'Google Calendar' }).getByRole('button', { name: 'Off' }).click();
  await A.waitForTimeout(300);
  await d.screenshot({ path: 'ft3-calendars.png' });
  await A.keyboard.press('Escape');
  await A.goto(base + '/calendar');
  await A.getByRole('button', { name: /sync/i }).first().click();
  assert.deepEqual(await A.getByLabel('Calendar service').locator('option').allInnerTexts(), ['Naver', 'iCloud']);
  await A.keyboard.press('Escape');
  await api('PUT', '/features', { naverCalendar: false, icloudCalendar: false });
  await A.goto(base + '/calendar');
  await A.getByRole('button', { name: /sync/i }).first().click();
  await A.getByText('The super administrator has turned off every calendar sync.', { exact: false }).waitFor();
  await A.keyboard.press('Escape');
});

console.log('console errors:', [...new Set(errs)]); await b.close();
