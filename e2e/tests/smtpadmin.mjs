import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// 관리 › 보안 › 메일 (SMTP): the 슈퍼관리자 gives the account to send from; a wrong one is told and not kept.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await p.screenshot({ path: `smtpadmin-fail-${failed}.png` }) } };
const req = async (method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json().catch(() => null); };
await req('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const dialog = p.getByRole('dialog', { name: '관리' });
const field = (name) => dialog.getByLabel(name, { exact: true });

await step('처음엔 꺼져 있고, 틀린 서버는 저장되지 않음', async () => {
  await p.goto(base);
  await p.locator('.topbar').getByRole('button', { name: /^관리/ }).click();
  await dialog.getByRole('tab', { name: '보안' }).click();
  await dialog.getByText('꺼져 있습니다.', { exact: false }).waitFor();
  await field('SMTP 서버').fill('127.0.0.1');
  await field('포트').fill('4699');
  await field('암호화').selectOption('starttls');
  await field('계정').fill('team@example.com');
  await field('비밀번호').fill('app-pass');
  await dialog.getByRole('button', { name: '연결 확인 후 저장' }).click();
  await dialog.getByRole('alert').getByText('SMTP 서버에 연결하지 못했습니다', { exact: false }).waitFor();
  assert.equal((await req('GET', '/admin/mail')).source, null);
});

await step('맞는 서버는 확인 후 저장되고, 테스트 메일이 옴', async () => {
  await field('포트').fill('4668');
  await field('암호화').selectOption('starttls');
  await dialog.getByRole('button', { name: '연결 확인 후 저장' }).click();
  await dialog.getByText('SMTP 서버에 연결해 확인하고 저장했습니다.').waitFor();
  await dialog.getByText('켜져 있습니다. team@example.com에서', { exact: false }).waitFor();
  assert.equal(await field('비밀번호').getAttribute('placeholder'), '저장됨 · 바꾸려면 새로 입력');
  await p.screenshot({ path: 'smtpadmin.png' });
  await dialog.getByRole('button', { name: '나에게 테스트 메일' }).click();
  await dialog.getByText('root@example.com(으)로 테스트 메일을 보냈습니다.', { exact: false }).waitFor();
  const mails = await (await fetch('http://127.0.0.1:4669/mail')).json();
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [['root@example.com', '[Mira Task] 테스트 메일']]);
});

await step('로그인 화면에 비밀번호 찾기가 바로 생김', async () => {
  const other = await (await browser.newContext()).newPage();
  await other.goto(base);
  await other.getByText('비밀번호를 잊으셨나요', { exact: false }).waitFor();
  await other.close();
});

await step('설정을 지우면 다시 꺼짐', async () => {
  await dialog.getByRole('button', { name: '이 설정 지우기' }).click();
  await dialog.getByRole('button', { name: '지우기' }).click();
  await dialog.getByText('꺼져 있습니다.', { exact: false }).waitFor();
});

assert.deepEqual(errs, []);
await browser.close();
if (failed) process.exit(1);
