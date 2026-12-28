import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// The notices of the 슈퍼관리자: written under 관리 → 공지, they show at once to everyone as bands under the top bar,
// up to three, the most pressing first.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' }); const errs = [];
const [ca, cb, cc] = await Promise.all([0, 1, 2].map(() => b.newContext({ viewport: { width: 1280, height: 850 } })));
const A = await ca.newPage(), B = await cb.newPage(), C = await cc.newPage();
for (const p of [A, B, C]) { p.setDefaultTimeout(8000); p.on('pageerror', (e) => errs.push('PAGE ' + e.stack)); }
let n = 0; const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); for (const [k, p] of [['a', A], ['b', B], ['c', C]]) await p.screenshot({ path: `ntfail-${++n}${k}.png` }) } };
const api = async (page, method, path, data) => {
  const res = await page.request.fetch(base + '/api' + path, { method, data, headers: H });
  assert.ok(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`);
  return res.json();
};
const band = (p) => p.locator('.announcement').first();
let editor;
const openNotice = async () => {
  await A.locator('.topbar').getByRole('button', { name: '관리', exact: true }).click();
  editor = A.getByRole('dialog', { name: '관리', exact: true });
  await editor.getByRole('tab', { name: '공지', exact: true }).click();
};

await api(A, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { token } = await api(A, 'POST', '/invites', {});
await api(B, 'POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });
await A.goto(base); await B.goto(base); await C.goto(base);
await B.locator('.topbar').waitFor();

await step('관리 → 공지: 내용, 주의, 로그인 화면에도 표시, 미리 보기 후 올리기', async () => {
  await openNotice();
  await editor.getByRole('button', { name: '새 공지 쓰기' }).click();
  await editor.getByLabel('공지 내용').fill('오늘 18시부터 30분 동안 서버 점검이 있습니다.\n자세히: https://example.com/maintenance');
  await editor.getByRole('group', { name: '공지 종류' }).getByRole('button', { name: '주의' }).click();
  await editor.getByLabel('로그인 화면에도 표시').check();
  await editor.locator('.announcement-preview .announcement.warning').getByText('오늘 18시부터').waitFor();
  await A.screenshot({ path: 'notice-editor.png' });
  await editor.getByRole('button', { name: '공지 올리기' }).click();
  await editor.locator('.announcement-list-text').getByText('오늘 18시부터').waitFor();
  await A.keyboard.press('Escape');
  await band(A).getByText('오늘 18시부터').waitFor();
});

await step('팀원 화면: 새로고침 없이 바로 뜨고, 주소는 링크', async () => {
  await band(B).getByText('오늘 18시부터').waitFor();
  assert.equal(await band(B).getAttribute('class'), 'announcement warning');
  assert.equal(await band(B).getByRole('link', { name: 'https://example.com/maintenance' }).getAttribute('target'), '_blank');
  await B.screenshot({ path: 'notice-band.png' });
});

await step('전광판처럼 흐름: 한 줄로 움직이고, 마우스를 올리면 멈추고, 움직임 줄이기면 멈춘 채', async () => {
  const track = band(B).locator('.announcement-text.marquee .marquee-track');
  await track.waitFor();
  const style = (what) => track.evaluate((e, w) => getComputedStyle(e)[w], what);
  assert.equal(await style('animationName'), 'marquee');
  assert.equal(await style('animationPlayState'), 'running');
  assert.equal(await band(B).locator('.announcement-text').evaluate((e) => getComputedStyle(e).whiteSpace), 'nowrap', '한 줄');
  assert.match(await track.innerText(), /있습니다\. · 자세히/, '줄바꿈은 한 줄로 이어짐');
  // Read at once: the text starts at the left of the band, not out of sight on the right.
  const start = await track.evaluate((e) => e.getBoundingClientRect().x + parseFloat(getComputedStyle(e).paddingLeft) - e.parentElement.getBoundingClientRect().x);
  assert.ok(start < 60, `처음부터 보임: ${start}`);
  const x1 = await track.evaluate((e) => e.getBoundingClientRect().x);
  await B.waitForTimeout(400);
  assert.ok((await track.evaluate((e) => e.getBoundingClientRect().x)) < x1, '왼쪽으로 움직임');
  await band(B).locator('.announcement-text').hover();
  assert.equal(await style('animationPlayState'), 'paused');
  await B.mouse.move(5, 400);
  await B.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await style('animationName'), 'none');
  await B.emulateMedia({ reducedMotion: null });
});

await step('로그인 화면에도 보임', async () => {
  await C.reload();
  await band(C).getByText('오늘 18시부터').waitFor();
  await C.locator('input[name=email]').waitFor();
  await C.screenshot({ path: 'notice-login.png' });
});

await step('팀원이 닫으면 사라지고, 새로고침해도 닫힌 채', async () => {
  await band(B).getByRole('button', { name: '공지 닫기' }).click();
  await band(B).waitFor({ state: 'detached' });
  await B.reload(); await B.locator('.topbar').waitFor();
  await B.waitForTimeout(500);
  assert.equal(await B.locator('.announcement').count(), 0);
  assert.equal(await A.locator('.announcement').count(), 1, '다른 사람에게는 그대로');
});

await step('긴급으로 고치면 닫았던 팀원에게 다시 뜨고, 닫아도 한 줄로 남아 펼칠 수 있음', async () => {
  await openNotice();
  await editor.locator('.announcement-list li').first().getByRole('button', { name: '고치기' }).click();
  await editor.getByLabel('공지 내용').fill('지금 서버를 점검합니다. 저장하지 않은 내용은 잃을 수 있습니다.');
  await editor.getByRole('group', { name: '공지 종류' }).getByRole('button', { name: '긴급' }).click();
  await editor.getByRole('button', { name: '공지 고치기' }).click();
  await editor.locator('.announcement-list-text').getByText('지금 서버를 점검합니다').waitFor();
  await A.keyboard.press('Escape');
  await B.locator('.announcement.urgent[role=alert]').getByText('지금 서버를 점검합니다').waitFor();
  await band(B).getByRole('button', { name: '공지 닫기' }).click();
  await B.locator('.announcement.urgent.folded').waitFor();
  await B.screenshot({ path: 'notice-folded.png' });
  await band(B).getByRole('button', { name: '공지 펼치기' }).click();
  await B.locator('.announcement.urgent:not(.folded)').waitFor();
});

await step('영어 화면의 팀원: 번역해서 보기, 원문 보기', async () => {
  const ce = await b.newContext({ viewport: { width: 1280, height: 850 }, locale: 'en-US' });
  const E = await ce.newPage(); E.setDefaultTimeout(8000); E.on('pageerror', (e) => errs.push('PAGE ' + e.stack));
  const { token: second } = await api(A, 'POST', '/invites', {});
  await api(E, 'POST', `/invites/${second}`, { name: 'Alex', email: 'alex@example.com', password: 'password-3' });
  await openNotice();
  await editor.locator('.announcement-list li').first().getByRole('button', { name: '고치기' }).click();
  await editor.getByLabel('공지 내용').fill('업무 안내: 회의 준비는 내일까지 마쳐 주세요.');
  await editor.getByRole('group', { name: '공지 종류' }).getByRole('button', { name: '안내' }).click();
  await editor.getByRole('button', { name: '공지 고치기' }).click();
  await editor.locator('.announcement-list-text').getByText('업무 안내').waitFor();
  await A.keyboard.press('Escape');
  assert.equal(await band(A).getByRole('button', { name: '번역해서 보기' }).count(), 0, '한국어 화면에 한국어 공지: 버튼 없음');
  await E.goto(base); await E.locator('.topbar').waitFor();
  await band(E).getByText('업무 안내').waitFor();
  await band(E).getByRole('button', { name: 'Translate' }).click();
  await band(E).getByText('Work guide').waitFor();
  await E.screenshot({ path: 'notice-translated.png' });
  await band(E).getByRole('button', { name: 'Show original' }).click();
  await band(E).getByText('업무 안내').waitFor();
  await band(E).getByRole('button', { name: 'Show translation' }).click();
  await band(E).getByText('Work guide').waitFor();
  await ce.close();
});

await step('공지는 세 개까지: 긴급, 주의, 안내 순서로 쌓이고, 네 번째는 쓸 수 없음', async () => {
  await openNotice();
  for (const [text, level] of [['점심시간이 바뀌었습니다.', '주의'], ['지금 네트워크를 점검합니다.', '긴급']]) {
    await editor.getByRole('button', { name: '새 공지 쓰기' }).click();
    await editor.getByLabel('공지 내용').fill(text);
    await editor.getByRole('group', { name: '공지 종류' }).getByRole('button', { name: level }).click();
    await editor.getByLabel('전광판처럼 흐르게').uncheck();
    await editor.getByRole('button', { name: '공지 올리기' }).click();
    await editor.locator('.announcement-list-text').getByText(text).waitFor();
  }
  assert.equal(await editor.getByRole('button', { name: '새 공지 쓰기' }).isDisabled(), true);
  await editor.getByText('공지는 세 개까지 올릴 수 있습니다').waitFor();
  await A.keyboard.press('Escape');
  await B.locator('.announcements .announcement').nth(2).waitFor();
  assert.deepEqual(await B.locator('.announcements .announcement').evaluateAll((all) => all.map((a) => a.className.replace('announcement ', ''))), ['urgent', 'warning', 'info']);
  const gap = await B.evaluate(() => document.querySelector('main').getBoundingClientRect().top - [...document.querySelectorAll('.announcements .announcement')].at(-1).getBoundingClientRect().bottom);
  assert.ok(Math.abs(gap) < 2, `보드가 띠 바로 아래에서 시작: ${gap}`);
  await B.screenshot({ path: 'notice-three.png' });
  // Closed one by one, the others stay.
  await B.locator('.announcement.warning').getByRole('button', { name: '공지 닫기' }).click();
  await B.locator('.announcement.warning').waitFor({ state: 'detached' });
  assert.equal(await B.locator('.announcements .announcement').count(), 2);
  // Taken down again, for what comes next.
  await openNotice();
  for (const text of ['점심시간이 바뀌었습니다.', '지금 네트워크를 점검합니다.']) {
    await editor.locator('.announcement-list li', { hasText: text }).getByRole('button', { name: '고치기' }).click();
    await editor.getByRole('button', { name: '공지 내리기' }).click();
    await editor.getByRole('button', { name: '정말 내리기' }).click();
    await editor.locator('.announcement-list li', { hasText: text }).waitFor({ state: 'detached' });
  }
  await A.keyboard.press('Escape');
});

await step('공지 내리기: 모두의 화면에서 바로 사라짐, 감사 로그에 남음', async () => {
  await openNotice();
  await editor.locator('.announcement-list li').first().getByRole('button', { name: '고치기' }).click();
  await editor.getByRole('button', { name: '공지 내리기' }).click();
  await editor.getByRole('button', { name: '정말 내리기' }).click();
  await editor.locator('.announcement-list').waitFor({ state: 'detached' });
  await A.keyboard.press('Escape');
  await B.locator('.announcement').waitFor({ state: 'detached' });
  assert.equal(await A.locator('.announcement').count(), 0);
  const kinds = (await api(A, 'GET', '/audit')).filter((e) => e.action === 'announcement').map((e) => e.detail.split(' ')[0]);
  assert.deepEqual(kinds.sort(), ['edit', 'edit', 'post', 'post', 'post', 'remove', 'remove', 'remove']);
});

await step('긴 공지를 적어도 관리 화면은 늘어나지 않고, 끝나는 시각의 달력 단추까지 보임', async () => {
  await openNotice();
  await editor.getByRole('button', { name: '새 공지 쓰기' }).click();
  await editor.getByLabel('공지 내용').fill('아주 긴 공지입니다. '.repeat(40) + 'https://example.com/' + 'x'.repeat(200));
  await editor.getByLabel('전광판처럼 흐르게').check();
  await editor.locator('.announcement-preview .announcement').waitFor();
  const fits = () => editor.evaluate((dialog) => {
    const pane = dialog.querySelector('.announcement-form').parentElement.getBoundingClientRect();
    const input = dialog.querySelector('.announcement-form input[type=datetime-local]').getBoundingClientRect();
    const form = dialog.querySelector('.announcement-form').getBoundingClientRect();
    return { form: Math.round(form.right), pane: Math.round(pane.right), input: Math.round(input.right), scroll: dialog.querySelector('.announcement-form').parentElement.scrollWidth - dialog.querySelector('.announcement-form').parentElement.clientWidth };
  });
  for (const marquee of [true, false]) {
    await editor.getByLabel('전광판처럼 흐르게').setChecked(marquee);
    const at = await fits();
    assert.ok(at.form <= at.pane && at.input <= at.pane && at.scroll <= 0, `전광판 ${marquee}: ${JSON.stringify(at)}`);
  }
  await A.screenshot({ path: 'notice-long.png' });
  await A.keyboard.press('Escape');
});

await b.close();
console.log('console errors:', JSON.stringify(errs));
