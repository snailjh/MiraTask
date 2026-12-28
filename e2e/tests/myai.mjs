import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Someone turns the AI summaries off for themselves in 내 계정 › 화면: they leave their screen at once, and stay on the
// others'. The rest of the AI stays for them.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const browser = await chromium.launch({ channel: 'chrome' });
const root = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const member = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const a = await root.newPage(), b = await member.newPage();
a.setDefaultTimeout(8000); b.setDefaultTimeout(8000);
const errs = []; for (const p of [a, b]) p.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await b.screenshot({ path: `myaifail-${failed}.png` }) } };
const req = async (ctx, method, path, data) => { const res = await ctx.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok(), `${method} ${path}: ${res.status()}`); return res.json(); };
await req(root, 'POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const invite = await req(root, 'POST', '/invites', { role: 'member' });
await req(member, 'POST', '/invites/' + invite.token, { name: '일반멤버', email: 'member@example.com', password: 'password-2' });
const id = (await req(root, 'POST', '/boards', { name: '팀 업무', isPublic: true })).id;
const memberId = (await req(member, 'GET', '/me')).user.id;
// Theirs, so that they may write in it and the editor offers the AI.
const card = await req(root, 'POST', `/boards/${id}/cards`, { title: '일반 작업', assigneeId: memberId, columnId: (await req(root, 'GET', `/boards/${id}`)).columns[0].id });
const summary = (p) => p.getByRole('link', { name: 'AI 요약', exact: true });
const askAi = (p) => p.getByRole('button', { name: 'AI에게 요청', exact: true });
const mine = async () => {
  await b.getByLabel('내 계정', { exact: true }).click();
  await b.getByRole('button', { name: '계정 설정' }).click();
  const d = b.getByRole('dialog', { name: '내 계정' });
  await d.getByRole('tab', { name: '화면' }).click();
  return d;
};

const summaryBox = (p) => p.locator('.ai-summary');

await step('내 계정 › 화면에서 AI 요약을 끄면 내 화면의 요약만 사라짐', async () => {
  for (const p of [a, b]) { await p.goto(`${base}/b/${id}`); await summaryBox(p).waitFor(); }
  const d = await mine();
  const group = d.getByRole('group', { name: 'AI 요약', exact: true });
  assert.equal(await group.getByRole('button', { name: '켜기' }).getAttribute('aria-pressed'), 'true');
  await group.getByRole('button', { name: '끄기' }).click();
  await d.getByRole('heading', { name: '콘텐츠 자동 번역' }).waitFor(); // the rest of the AI stays
  await b.screenshot({ path: 'myai-1-off.png' });
  await b.keyboard.press('Escape');
  await summaryBox(b).waitFor({ state: 'detached' });
  assert.equal((await req(member, 'GET', '/me')).settings.aiSummaries, false, '계정에 저장');
  // Asking stays beside the board, and the editor still has the AI.
  await summary(b).waitFor();
  await b.goto(`${base}/b/${id}/${card.number}`);
  await b.locator('.body-editor .tiptap').click();
  await askAi(b).waitFor();
  const refused = await member.request.get(`${base}/api/boards/${id}/summaries/board`, { headers: H });
  assert.equal(refused.status(), 403);
  // The others keep it.
  await a.reload(); await summaryBox(a).waitFor();
});

await step('다른 브라우저에서도 꺼진 채로, 다시 켜면 돌아옴', async () => {
  const other = await (await browser.newContext({ viewport: { width: 1400, height: 900 }, storageState: await member.storageState() })).newPage();
  await other.goto(`${base}/b/${id}`);
  await other.locator('.board').first().waitFor();
  await summary(other).waitFor();
  assert.equal(await summaryBox(other).count(), 0, '계정에 저장된 설정을 따름');
  await b.goto(`${base}/b/${id}`);
  const d = await mine();
  await d.getByRole('group', { name: 'AI 요약', exact: true }).getByRole('button', { name: '켜기' }).click();
  await b.keyboard.press('Escape');
  await summaryBox(b).waitFor();
  await summaryBox(other).waitFor({ timeout: 10_000 });
  await other.close();
});

console.log(`단계 ${2 - failed}개 통과, ${failed}개 실패`); console.log('errors:', errs);
await browser.close();
process.exit(failed ? 1 : 0);
