import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// The 슈퍼관리자 chooses the embedding model under 관리 → AI 설정 among those on the AI server, and is told when the one
// in use is not there.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
A.setDefaultTimeout(8000);
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `embedpick-fail-${failed}.png` }) } };
await A.request.post(base + '/api/setup', { headers: H, data: { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' } });
const open = async () => {
  await A.locator('.top-end').getByLabel('관리', { exact: true }).click();
  await A.getByRole('tab', { name: 'AI 설정', exact: true }).click();
  const s = A.getByLabel('임베딩 모델', { exact: true });
  await s.waitFor();
  return s;
};
const missing = () => A.getByText('지금 쓰는 임베딩 모델이 AI 서버에 없습니다');

await step('서버에 있는 임베딩 모델 중에서 고르고, 지금 것이 없으면 알림', async () => {
  await A.goto(base + '/');
  await A.locator('.board').first().waitFor();
  const s = await open();
  assert.deepEqual(await s.locator('option').allTextContents(), ['기본 (text-embedding-bge-m3) · 지금은 없음', 'embed']);
  assert.deepEqual(await A.getByLabel('AI 모델', { exact: true }).locator('option').allTextContents(), ['자동 (지금은 gemma-4-e4b)', 'gemma-4-e4b', 'model-26b · 처음에 느림'], '대화 모델 목록에는 없음');
  await missing().waitFor();
  await s.selectOption('embed');
  const bar = A.locator('.confirm-bar');
  await bar.getByText('임베딩 모델을 바꿉니다: embed.').waitFor();
  assert.equal(await missing().count(), 0, '고르는 동안에는 숨김');
  await bar.scrollIntoViewIfNeeded(); await A.screenshot({ path: 'embedpick-1-confirm.png' });
  assert.equal((await (await A.request.get(base + '/api/ai/models')).json()).embedChosen, null, '고르기만 해서는 바뀌지 않음');
  await bar.getByRole('button', { name: '이 모델로 바꾸기' }).click();
  await bar.waitFor({ state: 'detached' });
  assert.equal((await (await A.request.get(base + '/api/ai/models')).json()).embedModel, 'embed');
  await missing().waitFor({ state: 'detached' });
});

await step('새로 열어도 그대로, 기본으로 되돌리기', async () => {
  await A.reload();
  await A.locator('.board').first().waitFor();
  const s = await open();
  assert.equal(await s.inputValue(), 'embed');
  await s.scrollIntoViewIfNeeded(); await A.screenshot({ path: 'embedpick-2-saved.png' });
  await s.selectOption('');
  await A.locator('.confirm-bar').getByRole('button', { name: '이 모델로 바꾸기' }).click();
  await A.locator('.confirm-bar').waitFor({ state: 'detached' });
  assert.equal((await (await A.request.get(base + '/api/ai/models')).json()).embedModel, 'text-embedding-bge-m3');
  await missing().waitFor();
});

console.log(`단계 ${2 - failed}개 통과, ${failed}개 실패`); console.log('errors:', errs);
await b.close();
process.exit(failed ? 1 : 0);
