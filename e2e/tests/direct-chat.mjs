import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const first = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const second = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await first.newPage(), b = await second.newPage();
  a.setDefaultTimeout(20000); b.setDefaultTimeout(20000);
  const base = 'http://localhost:4555';
  const call = async (page, method, path, data) => {
    const response = await page.request.fetch(base + '/api' + path, { method, data, headers: { 'x-mira': '1' } });
    assert.ok(response.ok(), path);
    return response.json();
  };
  await call(a, 'POST', '/setup', { name: '김서연', email: 'a@example.com', password: 'password-1' });
  const { token } = await call(a, 'POST', '/invites');
  await call(b, 'POST', '/invites/' + token, { name: '박준호', email: 'b@example.com', password: 'password-2' });
  const { id } = await call(a, 'POST', '/boards', { name: '채팅 확인', isPublic: true });
  await a.goto(base + '/b/' + id); await b.goto(base + '/b/' + id);
  assert.equal(await a.locator('.top-end [data-tip="실시간 채팅"]').count(), 0);
  for (const page of [a, b]) await page.evaluate(() => {
    window.stripVibrations = 0;
    window.railVibrations = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.matches('.strip')) {
        window.stripVibrations++;
        window.stripVibrationOnTop = args[0].every((frame) => Number(frame.zIndex) >= 6);
      }
      if (this.matches('.splitter')) {
        window.railVibrations++;
        window.railFlashes = args[0].filter((frame) => frame.boxShadow?.includes('var(--accent)')).length;
        window.railShakeFrames = args[0].map((frame) => frame.transform).join();
      }
      if (this.matches('.strip')) window.stripShakeFrames = args[0].map((frame) => frame.transform).join();
      return animate.apply(this, args);
    };
  });
  await a.locator('.top-end').getByRole('button', { name: '팀원', exact: true }).click();
  const team = a.getByRole('dialog', { name: '팀원', exact: true });
  const target = team.locator('.avatar[role=button]').filter({ has: a.locator('.presence-mark[data-online]') });
  await target.first().waitFor();
  await target.first().dblclick();
  await team.waitFor({ state: 'detached' });
  const ad = a.locator('.direct-chat-dock'), bd = b.locator('.direct-chat-dock');
  await ad.getByText('상대방이 수락하면 대화할 수 있습니다.').waitFor();
  await b.waitForFunction(() => window.stripVibrations === 1);
  assert.equal(await b.evaluate(() => window.stripVibrationOnTop), true, '진동 중에도 띠가 너비 조절선 위에 표시됨');
  assert.equal(await b.locator('.top-end [data-tip="실시간 채팅"]').count(), 0);
  const chatBox = await b.locator('.strip-chat').boundingBox();
  const menuBox = await b.locator('.strip-board [aria-label="작업 추가"]').boundingBox();
  assert.ok(chatBox.y + chatBox.height <= menuBox.y, '채팅 버튼은 가운데 띠 상단');
  assert.equal(await b.locator('.strip-trash .strip-chat').count(), 0);
  assert.equal(await b.evaluate(() => window.railVibrations), 1, '띠 배경도 함께 진동');
  assert.equal(await b.evaluate(() => window.railFlashes), 3, '외곽선을 강조색으로 세 번 점멸');
  assert.equal(await b.evaluate(() => window.railShakeFrames === window.stripShakeFrames), true, '배경과 아이콘이 같은 폭으로 이동');
  await b.locator('.strip-board').getByRole('button', { name: /^채팅/ }).click();
  await bd.locator('.direct-chat-list > button').filter({ hasText: '김서연' }).click();
  await b.locator('.strip-chat .chat-unread').waitFor({ state: 'detached' });
  await bd.getByRole('button', { name: '수락', exact: true }).click();
  await b.emulateMedia({ reducedMotion: 'reduce' });
  const vibrations = await b.evaluate(() => window.stripVibrations);
  await ad.getByLabel('채팅 메시지').fill('같이 작업을 확인할까요?');
  await ad.getByRole('button', { name: '메시지 보내기' }).click();
  await bd.getByText('같이 작업을 확인할까요?', { exact: true }).waitFor();
  assert.equal(await b.evaluate(() => window.stripVibrations), vibrations, '동작 줄이기 설정에서는 흔들림 없음');
  await b.emulateMedia({ reducedMotion: 'no-preference' });
  await bd.getByLabel('채팅 메시지').fill('네, 확인하겠습니다.');
  await bd.getByLabel('채팅 메시지').press('Enter');
  await ad.getByText('네, 확인하겠습니다.', { exact: true }).waitFor();
  await a.waitForFunction(() => window.stripVibrations === 1);
  assert.equal(await ad.locator('.direct-chat-message > .avatar').count(), 2);
  assert.equal(await ad.locator('.direct-chat-person').count(), 0);
  await ad.getByRole('button', { name: '페이지 공유', exact: true }).click();
  const shared = bd.getByRole('link', { name: '공유 페이지 열기', exact: true });
  await shared.waitFor();
  assert.equal(await shared.getAttribute('href'), base + '/b/' + id);
  assert.equal(await a.locator('.shell > main').evaluate((el) => getComputedStyle(el).marginRight), '360px');
  await a.screenshot({ path: 'direct-chat-desktop.png' });
  await a.keyboard.press('Escape');
  await ad.waitFor({ state: 'detached' });
  assert.equal((await call(a, 'GET', '/direct-chats'))[0].messages.length, 3);
  await bd.getByLabel('채팅 메시지').fill('숨긴 뒤 새 소식');
  await bd.getByLabel('채팅 메시지').press('Enter');
  await a.locator('.strip-chat .chat-unread').getByText('1', { exact: true }).waitFor();
  await a.reload();
  await a.locator('.strip-chat .chat-unread').getByText('1', { exact: true }).waitFor();

  await a.locator('.strip-board').getByRole('button', { name: /^채팅/ }).click();
  await ad.locator('.direct-chat-list > button').filter({ hasText: '박준호' }).click();
  await ad.getByText('숨긴 뒤 새 소식', { exact: true }).waitFor();
  await a.locator('.strip-chat .chat-unread').waitFor({ state: 'detached' });
  await a.waitForFunction(async () => (await (await fetch('/api/direct-chats')).json())[0]?.readCount === 4);
  await ad.getByText('네, 확인하겠습니다.', { exact: true }).waitFor();
  const personal = (await call(a, 'GET', '/boards')).find((item) => item.isPersonal);
  await a.goto(base + '/b/' + personal.id);
  await a.locator('.strip-chat').waitFor();
  assert.equal(await a.locator('.strip-chat .chat-unread').count(), 0, '다른 보드로 이동한 뒤에도 읽은 메시지는 다시 세지 않음');
  await a.locator('.strip-board').getByRole('button', { name: /^채팅/ }).click();
  await a.locator('.direct-chat-list > button').filter({ hasText: '박준호' }).click();
  await ad.getByText('네, 확인하겠습니다.', { exact: true }).waitFor();
  await a.setViewportSize({ width: 390, height: 800 });
  await ad.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  await a.locator('.shell > main').evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  assert.equal(Math.round((await ad.boundingBox()).width), 378);
  assert.equal(await a.locator('.shell > main').evaluate((el) => getComputedStyle(el).marginRight), '0px');
  await a.screenshot({ path: 'direct-chat-mobile.png' });
  await ad.getByRole('button', { name: '대화 종료', exact: true }).click();
  await ad.getByRole('button', { name: '양쪽 대화 삭제', exact: true }).click();
  await bd.getByText('진행 중인 대화가 없습니다.', { exact: true }).waitFor();
  // The chat stays, with Mira at its top, who is always there.
  await bd.locator('.direct-chat-with-mira').waitFor();
  assert.equal(await a.locator('.strip-chat').count(), 1);
  assert.deepEqual(await call(a, 'GET', '/direct-chats'), []);
  assert.deepEqual(await call(b, 'GET', '/direct-chats'), []);
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, storageState: await first.storageState(),
  });
  const mobile = await mobileContext.newPage();
  mobile.setDefaultTimeout(20000);
  await mobile.goto(base + '/b/' + id);
  await mobile.locator('.top-end').getByRole('button', { name: '팀원', exact: true }).tap();
  await mobile.locator('.team-dialog .avatar[role=button]').first().tap();
  const choice = mobile.getByRole('dialog', { name: '채팅하기', exact: true });
  await choice.getByRole('button', { name: '채팅하기', exact: true }).tap();
  await mobile.locator('.direct-chat-dock').getByText('상대방이 수락하면 대화할 수 있습니다.').waitFor();
  await bd.locator('.direct-chat-list > button').filter({ hasText: '김서연' }).click();
  await bd.getByRole('button', { name: '거절', exact: true }).click();
  await mobile.locator('.direct-chat-dock').getByText('진행 중인 대화가 없습니다.', { exact: true }).waitFor();
  await mobileContext.close();
  console.log('ok   읽은 요청·메시지 재집계 방지, 새로고침 후 읽음 유지, 숨김 중 새 메시지만 집계, 상단 채팅 알림, 띠 배경과 아이콘 수신 진동 효과, 동작 줄이기, 더블클릭 요청, 수락, 양방향 실시간 채팅, 숨기기 유지, 모바일 레이어, 양쪽 삭제');
} finally { await browser.close(); }
