import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
const base = 'http://localhost:4555';
const browser = await chromium.launch({ channel: 'chrome' });
const request = async (ctx, method, path, data) => {
  const response = await ctx.request.fetch(base + '/api' + path, { method, data, headers: { 'x-mira': '1' } });
  assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
  return response.json();
};
// What the webhook sends, as an address elsewhere takes it.
const received = [];
const receiver = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  received.push({ raw, signature: req.headers['x-mira-signature'], body: JSON.parse(raw) });
  res.writeHead(200).end('ok');
}).listen(4671);
const errors = [];
try {
  const root = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  await request(root, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
  const boardId = (await request(root, 'POST', '/boards', { name: '연동 보드', isPublic: true })).id;
  const page = await root.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(String(e)));

  // A token, made in the account window, works for another program at once.
  await page.goto(base);
  await page.getByLabel('내 계정', { exact: true }).click();
  await page.getByRole('button', { name: '계정 설정' }).click();
  const account = page.getByRole('dialog', { name: '내 계정' });
  await account.getByRole('tab', { name: '보안' }).click();
  await account.getByLabel('이름', { exact: true }).fill('배포 봇');
  await account.getByLabel('권한').selectOption('write');
  await account.getByRole('button', { name: '토큰 만들기' }).click();
  const shown = account.getByRole('textbox', { name: /^배포 봇 토큰/ });
  await shown.waitFor();
  const token = await shown.inputValue();
  assert.match(token, /^mira_/);
  await account.locator('.api-tokens').screenshot({ path: 'apitoken-account.png' });
  const me = await (await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json();
  assert.equal(me.user.email, 'root@example.com');
  console.log('ok 내 계정에서 API 토큰을 만들고 바로 사용');
  await account.getByRole('button', { name: '닫기' }).click();

  // A webhook, given in the board menu, hears of a card the token makes.
  await page.goto(`${base}/b/${boardId}`);
  await page.getByLabel('보드 메뉴', { exact: true }).click();
  await page.getByRole('button', { name: '웹훅' }).click();
  const hooks = page.getByRole('dialog', { name: '연동 보드 웹훅' });
  await hooks.getByLabel('받을 주소').fill('http://localhost:4671/hook');
  await hooks.getByRole('button', { name: '웹훅 추가' }).click();
  const secretBox = hooks.getByRole('textbox', { name: /서명 비밀값/ });
  await secretBox.waitFor();
  const secret = await secretBox.inputValue();
  await hooks.getByText('아직 보낸 적이 없습니다').waitFor();
  console.log('ok 보드 메뉴의 웹훅 창에서 주소를 걸고 비밀값을 한 번 보여 줌');

  const columns = (await request(root, 'GET', `/boards/${boardId}`)).columns;
  const made = await fetch(`${base}/api/boards/${boardId}/cards`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ columnId: columns[0].id, title: '토큰으로 만든 카드' }),
  });
  assert.equal(made.status, 201);
  for (let i = 0; i < 50 && !received.length; i++) await new Promise((r) => setTimeout(r, 100));
  const [first] = received;
  assert.equal(first.body.event, 'card.created');
  assert.equal(first.body.card.title, '토큰으로 만든 카드');
  assert.equal(first.signature, `sha256=${createHmac('sha256', secret).update(first.raw).digest('hex')}`);
  console.log('ok 토큰으로 만든 카드가 서명된 웹훅으로 전달');

  await hooks.getByRole('button', { name: '시험 보내기' }).click();
  await page.getByText('시험 알림을 보냈습니다. 응답 200').waitFor();
  assert.equal(received.at(-1).body.event, 'ping');
  await hooks.getByText(/보냄 · HTTP 200/).waitFor();
  await hooks.screenshot({ path: 'apitoken-webhooks.png' });
  console.log('ok 시험 보내기와 마지막 응답 표시');
  console.log('console errors:', JSON.stringify(errors));
} catch (e) {
  console.log('FAIL', e.message);
  console.log('console errors:', JSON.stringify(errors));
  process.exitCode = 1;
} finally {
  receiver.close();
  await browser.close();
}
