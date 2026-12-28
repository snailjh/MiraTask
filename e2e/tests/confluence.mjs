import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
// Confluence is e2e/fake-confluence.mjs, on another address than Mira Task, as a company's Confluence would be.
const base = 'http://localhost:4555', H = { 'x-mira': '1' }, wiki = 'http://127.0.0.1:4671/confluence';
const b = await chromium.launch({ channel: 'chrome' }); const errs = [];
const c = await b.newContext({ viewport: { width: 1400, height: 860 }, locale: 'ko-KR' }); const A = await c.newPage(); A.setDefaultTimeout(6000);
const W = await c.newPage(); W.setDefaultTimeout(10_000);
for (const P of [A, W]) { P.on('pageerror', (e) => errs.push('PAGE ' + e.stack)); P.on('console', (m) => m.type() === 'error' && !/status of 40[14]/.test(m.text()) && errs.push(m.text())); }
let n = 0; const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { console.log('FAIL', t, '\n   ', String(e.message).split('\n').slice(0, 8).join('\n    ')); await W.screenshot({ path: `cffail-${++n}.png` }); await A.screenshot({ path: `cffail-${n}-mira.png` }) } };
await A.request.post(base + '/api/setup', { headers: H, data: { name: '관리자', email: 'root@example.com', password: 'password-1' } });
const { token } = await (await A.request.post(base + '/api/invites', { headers: H, data: {} })).json();
// 김서연 is here by that name, who wrote 백업 in Confluence; 박민수 is not.
const other = await b.newContext(); await other.request.post(`${base}/api/invites/${token}`, { headers: H, data: { name: '김서연', email: 'kim@example.com', password: 'password-2' } });
const unzip = (path) => JSON.parse(execFileSync('python3', ['-c', `import zipfile,json,sys,base64
z=zipfile.ZipFile(sys.argv[1]);bad=z.testzip()
print(json.dumps({'bad':bad,'files':{i.filename:base64.b64encode(z.read(i)).decode() for i in z.infolist()}}))`, path], { maxBuffer: 64 * 1024 * 1024 }).toString());
const read = (z, name) => Buffer.from(z.files[name], 'base64');
const api = async (path) => (await A.request.get(base + '/api' + path)).json();
let code; const panel = W.locator('#mira-confluence-export');
const press = async () => { await W.evaluate((c) => (0, eval)(decodeURIComponent(c.slice('javascript:'.length))), code); await panel.locator('.box').waitFor(); };
const get = async (at, fn) => { const [d] = await Promise.all([W.waitForEvent('download', { timeout: 30_000 }), fn()]); const path = `cf-${at}.zip`; await d.saveAs(path); return { name: d.suggestedFilename(), z: unzip(path) }; };
const admin = async () => { await A.goto(base); await A.locator('.topbar').getByRole('button', { name: /^관리/ }).click(); const d = A.getByRole('dialog', { name: '관리' }); await d.getByRole('tab', { name: '가져오기' }).click(); return d; };

await step('관리 → 가져오기: Confluence 북마클릿', async () => {
  const d = await admin();
  const link = d.getByRole('link', { name: 'Confluence를 Mira로' });
  code = await link.getAttribute('href');
  console.log('bookmarklet', code.length, 'chars');
  assert.match(code, /^javascript:/);
  assert.ok(code.length < 60_000, '즐겨찾기에 들어가는 길이: ' + code.length);
  await A.keyboard.press('Escape');
});

await step('Confluence가 아닌 화면, 로그인 안 된 화면', async () => {
  let said = '';
  A.once('dialog', async (x) => { said = x.message(); await x.dismiss(); });
  await A.evaluate((c) => (0, eval)(decodeURIComponent(c.slice('javascript:'.length))), code);
  for (let i = 0; i < 20 && !said; i++) await A.waitForTimeout(50);
  assert.match(said, /Confluence 화면에서 눌러 주세요/);
  await W.goto(wiki + '/display/DEV/Home');
  await press();
  assert.equal(await panel.locator('input').inputValue(), 'DEV', '보던 스페이스 키');
  await panel.getByRole('button', { name: '시험 (3쪽)' }).click();
  await panel.getByText('Confluence가 거절했습니다(401)', { exact: false }).waitFor();
});

await step('시험 3쪽: 홈과 그 아래, 댓글과 첨부까지', async () => {
  await c.addCookies([{ name: 'JSESSIONID', value: 'ok', domain: '127.0.0.1', path: '/' }]);
  await panel.getByRole('button', { name: '닫기' }).click();
  await press();
  const { name, z } = await get('trial', () => panel.getByRole('button', { name: '시험 (3쪽)' }).click());
  await panel.getByText('시험으로 받았습니다').waitFor();
  assert.match(name, /^DEV_\d{8}T\d+Z\.zip$/);
  assert.equal(z.bad, null, 'CRC가 모두 맞음');
  const folder = name.replace(/\.zip$/, '');
  const m = JSON.parse(read(z, folder + '/manifest.json'));
  assert.deepEqual([m.trial, m.complete, m.expected_pages, m.home, m.errors], [true, false, 55, '1001', []]);
  // A broken attachment is left out and told of; the page it is on comes.
  assert.deepEqual(m.skipped.map((x) => [x.id, x.file]), [['1002', '깨진.pdf']]);
  assert.match(m.skipped[0].error, /Confluence에 적힌 크기는 9999바이트인데 받은 파일은 100바이트입니다/);
  await panel.getByText('설치 · 깨진.pdf: Confluence에 적힌 크기는', { exact: false }).waitFor();
  assert.deepEqual(m.pages[1].attachments, []);
  // The diagram a macro draws is kept as it is shown; the picture from elsewhere is not fetched.
  assert.deepEqual(m.pages[1].images.map((x) => [x.path, x.src, x.mediaType]), [['images/1002/1_설치도.png', '/confluence/plugins/servlet/diagram/1002/%EC%84%A4%EC%B9%98%EB%8F%84.png', 'image/png']]);
  assert.deepEqual(m.pages.map((p) => p.id), ['1001', '1002', '1003']);
  assert.deepEqual(m.pages[0].children, ['1003', '1002'], 'Confluence에 보이는 순서');
  assert.equal(m.pages[2].comments, 3);
  const files = m.pages[2].attachments;
  assert.deepEqual(files.map((f) => f.path), ['attachments/1003/2001_구성도.png', 'attachments/1003/2002_체크리스트.txt']);
  for (const f of files) assert.equal(createHash('sha256').update(read(z, folder + '/' + f.path)).digest('hex'), f.sha256);
});

await step('전체: 50쪽이 넘어도 모두', async () => {
  await panel.getByRole('button', { name: '닫기' }).click();
  await press();
  const { name, z } = await get('all', () => panel.getByRole('button', { name: '전체 받기' }).click());
  await panel.getByText('받았지만 빠진 것이 있습니다').waitFor();
  await panel.getByText('페이지 55쪽, 댓글 3개, 첨부와 그림 3개', { exact: false }).waitFor();
  await panel.getByText('빠진 것은 빼고 가져올 수 있습니다', { exact: false }).waitFor();
  await W.screenshot({ path: 'cf1-all.png' });
  const m = JSON.parse(read(z, name.replace(/\.zip$/, '') + '/manifest.json'));
  assert.equal(m.complete, true);
  assert.equal(m.pages.length, 55);
  // As the first bookmarklet saved a page with a broken attachment: the page left out, as an error, the file not whole.
  const folder = name.replace(/\.zip$/, '');
  execFileSync('python3', ['-c', `import zipfile,json,sys
src=zipfile.ZipFile(sys.argv[1]);out=zipfile.ZipFile(sys.argv[2],'w');f=sys.argv[3]
for i in src.infolist():
  if i.filename.endswith('/pages/1005.json') or i.filename.endswith('/comments/1005.json'): continue
  d=src.read(i)
  if i.filename==f+'/manifest.json':
    m=json.loads(d);m['pages']=[p for p in m['pages'] if p['id']!='1005'];m['errors']=[{'id':'1005','error':'첨부 크기가 다릅니다: 표.xlsx'}];m['complete']=False;m.pop('skipped');d=json.dumps(m).encode()
  out.writestr(i,d)
out.close()`, 'cf-all.zip', 'cf-old.zip', folder]);
});

let boardId;
const tree = async () => Object.fromEntries((await api('/boards/' + boardId)).cards.filter((c) => c.number <= 9999).map((c) => [c.title, c]));

await step('시험 파일을 올리면 문서 보드로, 트리 그대로', async () => {
  const d = await admin();
  await d.getByLabel('Confluence zip 파일').setInputFiles('cf-trial.zip');
  await d.getByText('3쪽 (Confluence에는 55쪽) · 하위 페이지 2', { exact: false }).waitFor();
  await d.getByText('댓글 3개 · 첨부 3개', { exact: false }).waitFor();
  await d.getByText('Confluence에서 제대로 받지 못한 1건은 빼고 가져옵니다.').click();
  await d.getByText('설치 · 깨진.pdf: Confluence에 적힌 크기는', { exact: false }).waitFor();
  assert.equal(await d.getByLabel('만들 문서 보드 이름').inputValue(), '개발');
  await d.screenshot({ path: 'cf2-preview.png' });
  await d.getByRole('button', { name: '가져오기', exact: true }).click();
  await d.getByText('페이지 3쪽을 가져왔습니다', { exact: false }).waitFor({ timeout: 20_000 });
  await d.getByRole('button', { name: '보드로 가기' }).click();
  await A.waitForURL(/\/b\/\d+/);
  boardId = Number(/\/b\/(\d+)/.exec(A.url())[1]);
  const board = await api('/boards/' + boardId);
  assert.equal(board.board.kind, 'docs');
  const t = await tree();
  assert.deepEqual([t['운영 가이드'].pageParentId, t['백업'].pageParentId, t['설치'].pageParentId], [null, t['운영 가이드'].id, t['운영 가이드'].id]);
  assert.ok(t['백업'].pagePosition < t['설치'].pagePosition, '백업이 설치보다 위');
  const kim = (await api('/users')).find((u) => u.name === '김서연');
  assert.equal(t['백업'].createdBy, kim.id, '이름이 같은 팀원이 작성자');
  assert.equal(t['설치'].createdBy, (await api('/me')).user.id, '없는 사람은 가져온 사람');
  assert.equal(t['백업'].updatedAt, '2026-11-20T06:30:00.000Z', 'Confluence에서 고친 시각');
  assert.equal(t['백업'].assigneeId, null);
  assert.equal(t['백업'].commentCount, 3);
  assert.equal(t['백업'].fileCount, 2);
  assert.ok((await api('/audit')).some((e) => e.action === 'board-import' && e.detail === 'Confluence · 개발 · 3건'));
  assert.equal(t['설치'].fileCount, 1, '깨진 첨부는 빼고, 매크로 그림은 넣음');
});

await step('본문: 그림은 첨부 파일로, 페이지 링크는 여기 페이지로, 정보 패널·할 일 목록·코드', async () => {
  const t = await tree();
  await A.goto(`${base}/b/${boardId}/${t['백업'].number}`);
  const body = A.locator('.card-panel .tiptap');
  const pic = body.locator('img[alt="구성도.png"]');
  await pic.waitFor();
  assert.match(await pic.getAttribute('src'), /^\/api\/files\/[0-9a-f]{32}$/);
  await A.waitForFunction(() => document.querySelector('.card-panel img[alt="구성도.png"]')?.naturalWidth === 200);
  assert.equal(await body.locator('img').count(), 1, '이모티콘 그림은 글자로');
  await body.getByText('🙂').waitFor();
  await body.locator('blockquote').getByText('복원 시험은 매월 합니다.').waitFor();
  assert.deepEqual(await body.locator('ul[data-type="taskList"] > li').evaluateAll((l) => l.map((x) => x.getAttribute('data-checked'))), ['true', 'false']);
  await body.locator('pre').getByText('npm run backup').waitFor();
  await body.getByText('@김서연').waitFor();
  // 복원 is not in the trial: its link goes to Confluence until it is.
  assert.equal(await body.getByRole('link', { name: '복원' }).getAttribute('href'), `${wiki}/pages/viewpage.action?pageId=1004`);
  await A.getByText('Confluence · 박민수 · 2026-11-20 16:00', { exact: false }).waitFor();
  await A.getByText('· 답글', { exact: false }).waitFor();
  await A.getByText('본문 "파일 복사"에 단 댓글', { exact: false }).waitFor();
  await A.screenshot({ path: 'cf3-page.png' });
  await A.goto(`${base}/b/${boardId}/${t['설치'].number}`);
  const setup = A.locator('.card-panel .tiptap');
  await setup.locator('img[alt="설치도.png"]').waitFor();
  await A.waitForFunction(() => document.querySelector('.card-panel img[alt="설치도.png"]')?.naturalWidth === 200);
  await setup.getByText('[그림: outside.png]').waitFor();
  await A.goto(`${base}/b/${boardId}/${t['운영 가이드'].number}`);
  const home = A.locator('.card-panel .tiptap');
  assert.equal(await home.getByRole('link', { name: '백업' }).getAttribute('href'), `/b/${boardId}/${t['백업'].number}`);
  assert.equal(await home.getByRole('link', { name: '공식 문서' }).getAttribute('href'), 'https://example.com/docs');
  assert.equal(await home.getByRole('link', { name: '다른 스페이스' }).getAttribute('href'), `${wiki}/pages/viewpage.action?pageId=9999`);
  assert.equal(await A.locator('.card-panel .tiptap h1').count(), 0, '제목 1은 2로');
  assert.equal(await home.getByText('alert(1)').count(), 0);
  // 운영 가이드 links to 백업, which shows it.
  await A.goto(`${base}/b/${boardId}/${t['백업'].number}`);
  await A.getByRole('region', { name: '이 페이지를 가리키는 문서' }).getByRole('link', { name: '운영 가이드' }).waitFor();
});

await step('오류가 적힌 파일도 빼고 가져옴: 받지 못한 페이지는 알리기만', async () => {
  const d = await admin();
  await d.getByLabel('Confluence zip 파일').setInputFiles('cf-old.zip');
  await d.getByText('Confluence에서 제대로 받지 못한 1건은 빼고 가져옵니다.').click();
  await d.getByText('페이지 1005: 첨부 크기가 다릅니다: 표.xlsx').waitFor();
  await d.getByRole('button', { name: '이어서 가져오기' }).click();
  await d.getByText('페이지 54쪽을 가져왔습니다', { exact: false }).waitFor({ timeout: 30_000 });
  await d.getByText('Confluence에서 제대로 받지 못한 1건은 빼고 가져왔습니다.').waitFor();
  assert.equal((await tree())['노트 1005'], undefined);
});

await step('전체를 올리면 같은 보드에 나머지만, 남은 링크도 이어짐', async () => {
  const d = await admin();
  await d.getByLabel('Confluence zip 파일').setInputFiles('cf-all.zip');
  await d.getByText('이 스페이스는 개발 보드로 54쪽 가져온 적이 있습니다', { exact: false }).waitFor();
  await d.getByRole('button', { name: '이어서 가져오기' }).click();
  await d.getByText('페이지 55쪽을 가져왔습니다', { exact: false }).waitFor({ timeout: 30_000 });
  const t = await tree();
  assert.equal(Object.keys(t).length, 55, '두 번 들어간 것 없음');
  assert.equal(t['복원'].pageParentId, t['백업'].id);
  assert.equal((await api('/boards')).filter((x) => x.name === '개발').length, 1);
  await A.goto(`${base}/b/${boardId}/${t['백업'].number}`);
  assert.equal(await A.locator('.card-panel .tiptap').getByRole('link', { name: '복원' }).getAttribute('href'), `/b/${boardId}/${t['복원'].number}`, '시험 때 Confluence로 가던 링크');
  await A.goto(`${base}/b/${boardId}/${t['설치'].number}`);
  assert.equal(await A.locator('.card-panel .tiptap').getByRole('link', { name: '복원 문서' }).getAttribute('href'), `/b/${boardId}/${t['복원'].number}`, '제목 주소(/display/DEV/복원)로 된 링크');
  await A.screenshot({ path: 'cf4-tree.png' });
});

await step('Confluence 파일을 Jira 칸에, Jira가 아닌 파일은 Confluence 칸에서 막음', async () => {
  const d = await admin();
  await d.getByLabel('zip 파일', { exact: true }).setInputFiles('cf-trial.zip');
  await d.getByText('Confluence에서 받은 파일입니다', { exact: false }).waitFor();
  await d.getByLabel('Confluence zip 파일').setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await d.getByText('zip 파일이 아니거나', { exact: false }).waitFor();
});

console.log('console errors:', [...new Set(errs)]); await b.close();
