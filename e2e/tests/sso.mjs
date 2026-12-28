import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = 'http://localhost:4555';
const browser = await chromium.launch({ channel: 'chrome' });
const request = async (ctx, method, path, data) => {
  const response = await ctx.request.fetch(base + '/api' + path, { method, data, headers: { 'x-mira': '1' } });
  assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
  return response.json();
};
const errors = [];
/** A browser of its own, at `path`, that logs in at the fake provider as `email`. */
async function viaSso(path, email, button = 'Company 계정으로 로그인') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base + path);
  await page.getByRole('link', { name: button, exact: true }).click();
  await page.waitForURL(/localhost:4670\/auth/);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => u.origin === base);
  return { ctx, page };
}
try {
  const root = await browser.newContext();
  await request(root, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });

  const first = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const login = await first.newPage();
  await login.goto(base);
  await login.getByRole('link', { name: 'Company 계정으로 로그인', exact: true }).waitFor();
  await login.getByText('또는 이메일로 로그인').waitFor();
  await login.locator('.auth-card').screenshot({ path: 'sso-login.png' });
  console.log('ok 로그인 화면에 SSO 버튼과 구분선');

  const boss = await viaSso('/', 'root@example.com');
  assert.equal((await request(boss.ctx, 'GET', '/me')).user.email, 'root@example.com');
  assert.equal(new URL(boss.page.url()).hash, '');
  console.log('ok 같은 이메일 계정으로 SSO 로그인');

  await boss.page.getByLabel('내 계정', { exact: true }).click();
  await boss.page.getByRole('button', { name: '계정 설정' }).click();
  const account = boss.page.getByRole('dialog');
  await account.getByRole('tab', { name: '보안' }).click();
  await account.getByRole('heading', { name: '연결된 SSO 계정' }).waitFor();
  await account.getByText('Company', { exact: true }).waitFor();
  await account.screenshot({ path: 'sso-account.png' });
  console.log('ok 내 계정 보안 탭에 연결된 SSO 계정');

  const stranger = await viaSso('/', 'stranger@example.com');
  await stranger.page.getByText('이 이메일로 가입한 계정이 없습니다. 관리자에게 초대 링크를 받아 가입해 주세요.').waitFor();
  assert.equal(new URL(stranger.page.url()).hash, '', 'the answer is taken off the address');
  assert.equal((await request(stranger.ctx, 'GET', '/me')).user, null);
  console.log('ok 가입하지 않은 이메일은 안내와 함께 로그인 화면');

  const { token } = await request(root, 'POST', '/invites', { role: 'member' });
  const joined = await viaSso(`/invite/${token}`, 'new@example.com', 'Company 계정으로 가입');
  const me = (await request(joined.ctx, 'GET', '/me')).user;
  assert.deepEqual([me.email, me.name, me.role], ['new@example.com', 'new', 'member']);
  await joined.page.getByLabel('내 계정', { exact: true }).waitFor();
  console.log('ok 초대 링크에서 SSO로 가입하고 바로 로그인');
  console.log('console errors:', JSON.stringify(errors));
} catch (e) {
  console.log('FAIL', e.message);
  console.log('console errors:', JSON.stringify(errors));
  process.exitCode = 1;
} finally {
  await browser.close();
}
