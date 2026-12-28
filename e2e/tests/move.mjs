import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Moving the whole server: the 슈퍼관리자 makes a locked file under 관리 → 백업, and a new server takes it in on its
// first page, starts again, and the old accounts log in to the old boards and files.
const base = 'http://localhost:4555', next = 'http://localhost:4556', H = { 'x-mira': '1' };
const root = { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' };
const PASS = '이사 암호 1234';
const work = mkdtempSync(join(tmpdir(), 'mira-move-e2e-'));
const b = await chromium.launch({ channel: 'chrome' }); const errs = [];
const c = await b.newContext({ viewport: { width: 1280, height: 850 }, acceptDownloads: true }); const A = await c.newPage(); A.setDefaultTimeout(8000);
const d = await b.newContext({ viewport: { width: 1280, height: 850 } }); const B = await d.newPage(); B.setDefaultTimeout(8000);
for (const p of [A, B]) p.on('pageerror', (e) => errs.push('PAGE ' + e.stack));
let n = 0; const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `mvfail-${++n}a.png` }); await B.screenshot({ path: `mvfail-${n}b.png` }) } };
const api = async (page, method, path, data) => {
  const res = await page.request.fetch(base + '/api' + path, { method, data, headers: H });
  assert.ok(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`);
  return res.json();
};

// The new server, started again whenever it stops, as launchd and Docker do.
const server = spawn('bash', ['-c', 'while true; do node server/index.ts; sleep 0.3; done'], {
  cwd: process.env.E2E_APP, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, PORT: '4556', DATA_DIR: join(work, 'data'), AI_SETUP_CHECK: 'off', TUTORIAL: 'off', LLM_URL: 'http://127.0.0.1:9/v1', LABEL_DELAY: '36000000' },
});
let log = ''; server.stdout.on('data', (x) => (log += x)); server.stderr.on('data', (x) => (log += x));
for (let i = 0; i < 50 && !(await fetch(next + '/api/me').then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));

const file = join(work, 'move.mira');
let boardId, cardNumber;
try {
  await step('기존 서버: 보드, 카드, 첨부파일을 만든 뒤 관리 → 백업에서 이사용 파일 만들기', async () => {
    await api(A, 'POST', '/setup', root);
    boardId = (await api(A, 'POST', '/boards', { name: '이사 가는 보드', isPublic: true })).id;
    const detail = await api(A, 'GET', `/boards/${boardId}`);
    const card = await api(A, 'POST', `/boards/${boardId}/cards`, { title: '함께 옮겨질 카드', columnId: detail.columns[0].id });
    cardNumber = card.number;
    const up = await A.request.fetch(`${base}/api/cards/${card.id}/files?name=${encodeURIComponent('메모.txt')}`, { method: 'POST', data: Buffer.from('옮겨질 첨부파일'), headers: { ...H, 'content-type': 'text/plain' } });
    assert.equal(up.status(), 201);
    await A.goto(base);
    await A.locator('.topbar').getByRole('button', { name: '관리', exact: true }).click();
    const dialog = A.getByRole('dialog', { name: '관리', exact: true });
    await dialog.getByRole('tab', { name: '백업과 이사', exact: true }).click();
    await dialog.getByRole('heading', { name: '다른 서버로 이사' }).scrollIntoViewIfNeeded();
    const out = dialog.locator('form.move-form').filter({ has: A.locator('input[name=again]') });
    await out.getByLabel('내 비밀번호').fill(root.password);
    await out.locator('input[name=passphrase]').fill(PASS);
    await out.locator('input[name=again]').fill('다른 암호 1234');
    await out.getByRole('button', { name: '이사용 파일 만들기' }).click();
    await dialog.getByText('두 파일 암호가 서로 다릅니다.').waitFor();
    await out.locator('input[name=again]').fill(PASS);
    await out.getByRole('button', { name: '이사용 파일 만들기' }).click();
    await dialog.getByText('이사용 파일을 만들었습니다.').waitFor();
    await dialog.getByText(/계정 1개, 보드 \d+개, 카드 1개, 첨부파일과 사진 1개/).waitFor();
    await A.screenshot({ path: 'move-out.png' });
    const [download] = await Promise.all([A.waitForEvent('download'), dialog.getByRole('link', { name: /내려받기/ }).click()]);
    assert.match(download.suggestedFilename(), /^mira-move-\d{4}-\d\d-\d\d\.mira$/);
    await download.saveAs(file);
    assert.ok(statSync(file).size > 1000);
    assert.equal(readFileSync(file).indexOf(Buffer.from('함께 옮겨질 카드')), -1, '암호 없이는 읽을 수 없음');
  });

  await step('새 서버 첫 화면: 기존 서버에서 가져오기, 틀린 암호는 거절', async () => {
    await B.goto(next);
    await B.getByRole('button', { name: '기존 서버에서 가져오기' }).click();
    await B.getByRole('heading', { name: '기존 서버에서 가져오기' }).waitFor();
    await B.getByLabel('이사용 파일').setInputFiles(file);
    await B.getByLabel('파일 암호').fill('틀린 암호 0000');
    await B.getByRole('button', { name: '가져오기', exact: true }).click();
    await B.getByText('암호가 맞지 않거나 파일이 손상되었습니다.').waitFor();
  });

  await step('맞는 암호: 옮겨 오고 서버가 다시 시작한 뒤 기존 계정으로 로그인', async () => {
    await B.getByLabel('파일 암호').fill(PASS);
    await B.getByRole('button', { name: '가져오기', exact: true }).click();
    await B.getByRole('heading', { name: '옮겨 왔습니다' }).waitFor();
    await B.getByText(/계정 1개, 보드 \d+개, 카드 1개, 첨부파일과 사진 1개/).waitFor();
    await B.screenshot({ path: 'move-in.png' });
    await B.getByText('서버가 다시 시작했습니다. 기존 계정으로 로그인하세요.').waitFor({ timeout: 30000 });
    await B.getByRole('button', { name: '로그인하기' }).click();
    await B.locator('input[name=email]').fill(root.email);
    await B.locator('input[name=password]').fill(root.password);
    await B.locator('form button.primary').click();
    await B.locator('.topbar').waitFor();
    await B.goto(`${next}/b/${boardId}/${cardNumber}`);
    await B.getByText('메모.txt').first().waitFor();
    const board = await (await B.request.get(`${next}/api/boards/${boardId}`)).json();
    assert.deepEqual(board.cards.map((x) => x.title), ['함께 옮겨질 카드']);
    assert.match(log, /다른 서버에서 가져왔습니다/);
  });

  await step('새 서버 관리 → 백업: 옮겨 온 알림과 확인할 것, 확인하면 사라짐', async () => {
    await B.keyboard.press('Escape');
    await B.locator('.topbar').getByRole('button', { name: '관리', exact: true }).click();
    const dialog = B.getByRole('dialog', { name: '관리', exact: true });
    await dialog.getByRole('tab', { name: '백업과 이사', exact: true }).click();
    const notice = dialog.locator('.move-notice');
    await notice.getByText(/다른 서버에서 옮겨 왔습니다/).waitFor();
    assert.equal(await notice.locator('.move-checklist li').count(), 4);
    await B.screenshot({ path: 'move-notice.png' });
    await notice.getByRole('button', { name: '모두 확인했습니다' }).click();
    await notice.waitFor({ state: 'detached' });
  });

  await step('쓰고 있는 서버 관리 → 백업과 이사: 다른 서버에서 가져오기, 비밀번호와 확인을 거쳐 바꾸고 로그인 화면으로', async () => {
    const dialog = B.getByRole('dialog', { name: '관리', exact: true });
    await dialog.getByRole('heading', { name: '다른 서버에서 가져오기' }).scrollIntoViewIfNeeded();
    const form = dialog.locator('form.move-form').filter({ has: B.locator('input[type=file]') });
    await form.locator('input[type=file]').setInputFiles(file);
    await form.locator('input[name=passphrase]').fill(PASS);
    await form.locator('input[name=password]').fill('틀린 비밀번호');
    const go = form.getByRole('button', { name: '가져와서 바꾸기' });
    assert.ok(await go.isDisabled(), '확인 전에는 누를 수 없음');
    await form.getByLabel('이 서버의 보드, 카드, 계정과 모든 기록이 파일의 것으로 바뀝니다').check();
    await go.click();
    await form.getByText('내 비밀번호가 맞지 않습니다.').waitFor();
    await form.locator('input[name=password]').fill(root.password);
    await go.click();
    await dialog.getByText('이사용 파일을 확인했습니다.').waitFor();
    await B.screenshot({ path: 'move-in-admin.png' });
    // Started again with the file's accounts, in which this login is not: the login page.
    await B.locator('input[name=email]').waitFor({ timeout: 30000 });
    assert.equal((log.match(/다른 서버에서 가져왔습니다/g) ?? []).length, 2);
  });
} finally {
  await b.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 500));
  rmSync(work, { recursive: true, force: true });
}
console.log('console errors:', JSON.stringify(errs));
