// 오라클 (server/oracle.ts): the words people ask by that the manual does not use, learned from Mira where she was
// sure and the search agreed, in two questions; found by after as a word of the page's title; taken back by a
// 슈퍼관리자, and not learned again.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { ABSENT_READ_SYSTEM, HELP_READ_SYSTEM } from '../server/help.ts';
import { absencesOf, hear, learned, subjectOf, wordsToLearn } from '../server/oracle.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-oracle-'));
after(() => rmSync(temp, { recursive: true, force: true }));

test('the words a question is asked by that no page of the manual has: not a name, without what is said after them', () => {
  const page = { slug: '1대1-대화', title: '1:1 대화', text: '다른 사람에게 바로 말을 겁니다.' };
  const words = [{ forms: ['메신저로'], stem: '메신저로' }, { forms: ['바로'], stem: '바로' }, { forms: ['김철수'], stem: '김철수' }, { forms: ['흔한말'], stem: '흔한말' }];
  // 흔한말 is on many pages; 바로 on one, as 처리 is: the manual's own words; 김철수 is someone's name.
  assert.deepEqual(wordsToLearn({ words, onPages: [0, 1, 0, 30], page }, ['김철수']), ['메신저']);
  assert.deepEqual(wordsToLearn({ words, onPages: [0, 1, 0, 30], page: null }, []), [], 'of no page, nothing');
  // Two letters stay: 결과 is not 결.
  assert.deepEqual(wordsToLearn({ words: [{ forms: ['결과'], stem: '결과' }], onPages: [0], page }, []), ['결과']);
  // What a question is put in: not what it asks of.
  assert.deepEqual(wordsToLearn({ words: [{ forms: ['가능해'], stem: '가능해' }, { forms: ['가능'], stem: '가능' }], onPages: [0, 0], page }, []), []);
});

test('a word heard as two pages\' is learned as neither\'s: it says no one page', () => {
  const db = openDb(':memory:');
  const x = { all: (sql: string, ...a: never[]) => db.prepare(sql).all(...a) as never, get: (sql: string, ...a: never[]) => db.prepare(sql).get(...a) as never, run: (sql: string, ...a: never[]) => { db.prepare(sql).run(...a); } };
  const heard = (question: string, slug: string) => hear(x as never, 'ko', { question, after: false, words: [{ forms: ['쪽지'], stem: '쪽지' }], onPages: [0], page: { slug, title: slug, text: '' }, sure: { page: 1, has: 1 }, does: true });
  heard('쪽지 보내려면?', '1대1-대화');
  heard('쪽지 기능 있어?', '1대1-대화');
  assert.deepEqual(learned(x as never, 'ko').map((w) => ({ ...w })), [{ word: '쪽지', slug: '1대1-대화' }]);
  heard('쪽지 알림 오게 하려면?', '알림');
  assert.deepEqual(learned(x as never, 'ko'), [], 'heard as 알림\'s too');
});

test('the oracle learns from Mira what the manual does not say, where she is sure and the search agrees, in two questions, and a word taken back is not learned again', async () => {
  // How sure the reader is, of all it writes: one token.
  let sure = 0.99;
  const llm = createServer(async (req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'small', type: 'llm', state: 'loaded' }] }));
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body || '{}');
    if (!request.messages) return res.writeHead(404).end('{}');
    const [{ content: system }, { content: asked }] = request.messages;
    const reply = (content: string) => {
      const logprobs = request.logprobs && { content: [{ token: content, bytes: [...new TextEncoder().encode(content)], logprob: Math.log(sure) }] };
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null, ...(logprobs && { logprobs }) }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
    };
    if (system.startsWith(HELP_READ_SYSTEM)) {
      const q = asked.split('# 질문\n').at(-1) ?? '';
      return reply(JSON.stringify(/메신저|그건/.test(q) ? { need: '바로 말 걸기', pages: ['1:1 대화'], has: '있음', world: '사용법' } : { need: q, pages: [], has: '없음', world: '사용법' }));
    }
    reply('답입니다.');
  });
  await new Promise<void>((done) => llm.listen(0, '127.0.0.1', done));
  after(() => { llm.closeAllConnections(); llm.close(); });

  const dir = mkdtempSync(join(temp, 'manual-'));
  mkdirSync(join(dir, 'ko', '01-시작'), { recursive: true });
  writeFileSync(join(dir, 'ko', '01-시작', 'index.md'), '# 시작하기\n\n[1:1 대화](page:1대1-대화), [라벨](page:라벨)을 봅니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '01-1대1-대화.md'), '# 1:1 대화\n\n## 이럴 때 씁니다\n\n다른 사람에게 바로 말을 걸 때 씁니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '02-라벨.md'), '# 라벨\n\n## 이럴 때 씁니다\n\n카드를 나눠 볼 때 씁니다.\n');
  const db = openDb(':memory:');
  const app = createApp(db, mkdtempSync(join(temp, 'files-')), { url: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1` } as never, undefined, null, null);
  app.manual.start(dir);
  const client = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') ?? '';
      return { status: res.status, data: type.includes('ndjson') ? (await res.text()).trim().split('\n').map((l) => JSON.parse(l)) : type.includes('json') ? await res.json() : null } as { status: number; data: any };
    };
  };
  const admin = client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const member = client();
  await member('POST', `/invites/${(await admin('POST', '/invites')).data.token}`, { name: '팀원', email: 'member@example.com', password: 'password-1' });
  const ask = (question: string, turns: { role: 'me' | 'ai'; text: string }[] = []) => member('POST', '/ai/help', { question, turns, screen: 'any' });
  const words = async () => (await admin('GET', '/ai/oracle')).data.words as { id: number; word: string; title: string; heard: number }[];

  // Unsure: heard of nothing. Then sure, but the same question twice is one question.
  sure = 0.7;
  await ask('메신저 가능해?');
  sure = 0.99;
  await ask('메신저로 말 걸 수 있어?');
  await ask('메신저로 말 걸 수 있어?');
  assert.deepEqual(await words(), [], 'heard in one question yet');
  // A question that leans on the one before: not of what it says.
  await ask('그건 메신저 말고는 안 돼?', [{ role: 'me', text: '라벨 붙이려면?' }, { role: 'ai', text: '…' }]);
  assert.deepEqual(await words(), []);
  // A second question: learned.
  await ask('메신저처럼 보내고 싶어');
  const [learned] = await words();
  assert.deepEqual([learned.word, learned.title, learned.heard], ['메신저', '1:1 대화', 2]);
  assert.equal((await member('GET', '/ai/oracle')).status, 403, 'the 슈퍼관리자\'s');

  // Found by it after, without the AI: as a word of the page's title.
  process.env.HELP_READ = 'words';
  try {
    const found = await ask('메신저 쓰고 싶은데');
    assert.equal(found.data[0].sources[0]?.title, '1:1 대화');
    // Taken back: not found by it, nor learned again.
    await admin('DELETE', `/ai/oracle/${learned.id}`);
    assert.notEqual((await ask('메신저 쓰고 싶은데')).data[0].sources[0]?.title, '1:1 대화');
  } finally {
    delete process.env.HELP_READ;
  }
  await ask('메신저 되나요?');
  await ask('메신저로 연락하려면?');
  assert.deepEqual(await words(), [], 'not learned again');
  assert.match((await admin('GET', '/audit')).data.entries?.[0]?.detail ?? JSON.stringify((await admin('GET', '/audit')).data), /메신저 1:1 대화/);
});

test('the ledger of what Mira Task does not do: its rows, each by its names and the other words in brackets, and what is done instead', () => {
  const text = '다른 도구에는 있지만 없는 기능입니다.\n\n| 없는 기능 | 대신 쓰는 방법 |\n|---|---|\n| 모바일 앱 (아이폰, 안드로이드) | 브라우저에서 씁니다. |\n| 화상회의, 음성 통화 | 1:1 대화로 글을 주고받습니다. |\n\n끝.';
  assert.deepEqual(absencesOf(text), [
    { names: [{ name: '모바일 앱', terms: ['모바일 앱', '아이폰', '안드로이드'] }], instead: '브라우저에서 씁니다.' },
    { names: [{ name: '화상회의', terms: ['화상회의'] }, { name: '음성 통화', terms: ['음성 통화'] }], instead: '1:1 대화로 글을 주고받습니다.' },
  ]);
  assert.deepEqual(absencesOf('표가 없는 글'), []);
  assert.deepEqual(['모바일 앱', '화상회의', '글자 크기 설정'].map(subjectOf), ['모바일 앱이', '화상회의가', '글자 크기 설정이']);
});

test('asked of what the ledger says Mira Task does not do, Mira says so by it, with what is done instead and its pages, without the AI; not where a word of it is of another thing, nor of the work on a board', async () => {
  const told: string[] = [];
  const readers: string[] = [];
  const rows: { system: string; asked: string }[] = [];
  const llm = createServer(async (req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'small', type: 'llm', state: 'loaded' }] }));
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body || '{}');
    // How near a question is to each row of the ledger, by meaning: of 태블릿, the row of 모바일 앱; of 권한, every row
    // alike. Only of the rows, as they are checked by, so that the pages are found by their words and the AI's reading
    // here, as they are without it.
    if (req.url?.endsWith('/embeddings') && request.input?.includes('모바일 앱 (아이폰, 안드로이드)')) {
      const rowsOf = ['모바일 앱 (아이폰, 안드로이드)', '화상회의, 음성 통화', '카드 복사', '유료 플랜, 결제'];
      const of = (t: string) => rowsOf.includes(t) ? rowsOf.map((r) => (r === t ? 1 : 0)) : /태블릿/.test(t) ? [1, 0, 0, 0] : [0.5, 0.5, 0.5, 0.5];
      return res.end(JSON.stringify({ data: request.input.map((t: string, index: number) => ({ index, embedding: of(t) })) }));
    }
    if (!request.messages) return res.writeHead(404).end('{}');
    const [{ content: system }, { content: asked }] = request.messages;
    const reply = (content: string) => res.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
    if (system.startsWith(HELP_READ_SYSTEM)) {
      const q = asked.split('# 질문\n').at(-1) ?? '';
      readers.push(system);
      // As a small model reads them: an app it has never heard of as there, near the overview.
      return reply(JSON.stringify(/결제 모듈.*맡/.test(q) ? { need: q, pages: [], world: '이 보드' }
        : /줌/.test(q) ? { need: '화상 회의 기능을 쓰고 싶음', pages: ['1:1 대화'], has: '비슷한 것만', world: '사용법' }
        : /남기려면/.test(q) ? { need: '화상 회의 내용을 글로 남기기', pages: ['1:1 대화'], has: '있음', world: '사용법' }
        : /태블릿/.test(q) ? { need: '태블릿에서 쓰는 앱 찾기', pages: [], has: '없음', world: '사용법' }
        : /권한/.test(q) ? { need: '내가 가진 권한 확인하기', pages: [], has: '비슷한 것만', world: '사용법' }
        : /링크 보내기/.test(q) ? { need: '카드 링크 보내기', pages: ['카드 링크와 PDF'], has: '있음', world: '사용법' } : /링크/.test(q) ? { need: '카드 링크 복사', pages: ['카드 링크와 PDF'], has: '있음', world: '사용법' } : { need: q, pages: ['1:1 대화'], has: '비슷한 것만', world: '사용법' }));
    }
    // Which row of the ledger: asked apart, and only where the manual was read as not doing it.
    if (system.startsWith(ABSENT_READ_SYSTEM)) {
      rows.push({ system, asked });
      return reply(JSON.stringify({ absent: /태블릿/.test(asked) ? '모바일 앱' : /링크 보내기/.test(asked) ? '카드 복사' : /권한/.test(asked) ? '유료 플랜 (결제)' : '' }));
    }
    told.push(asked);
    reply('답입니다.');
  });
  await new Promise<void>((done) => llm.listen(0, '127.0.0.1', done));
  after(() => { llm.closeAllConnections(); llm.close(); });

  const dir = mkdtempSync(join(temp, 'manual-'));
  mkdirSync(join(dir, 'ko', '01-시작'), { recursive: true });
  writeFileSync(join(dir, 'ko', '01-시작', 'index.md'), '# 시작하기\n\n[1:1 대화](page:1대1-대화)를 봅니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '01-1대1-대화.md'), '# 1:1 대화\n\n## 이럴 때 씁니다\n\n다른 사람에게 바로 말을 걸 때 씁니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '02-카드-링크와-PDF.md'), '# 카드 링크와 PDF\n\n## 이럴 때 씁니다\n\n카드의 링크를 복사해 보낼 때 씁니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '03-없는-기능.md'), '# Mira Task에 없는 기능\n\n| 없는 기능 | 대신 쓰는 방법 |\n|---|---|\n| 모바일 앱 (아이폰, 안드로이드) | Mira Task는 컴퓨터의 브라우저에서 씁니다. |\n| 화상회의, 음성 통화 | 팀원과는 [1:1 대화](page:1대1-대화)로 글을 주고받습니다. |\n| 카드 복사 | 카드의 주소는 복사해 보낼 수 있습니다([카드 링크와 PDF](page:카드-링크와-PDF)). |\n| 유료 플랜, 결제 | 돈을 내는 플랜이 없습니다. |\n');
  const db = openDb(':memory:');
  const app = createApp(db, mkdtempSync(join(temp, 'files-')), { url: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1` } as never, undefined, null, null);
  app.manual.start(dir);
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, data: type.includes('ndjson') ? (await res.text()).trim().split('\n').map((l) => JSON.parse(l)) : type.includes('json') ? await res.json() : null } as { status: number; data: any };
  };
  await call('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const ask = (question: string) => call('POST', '/ai/help', { question, turns: [], screen: 'any' });

  // By a word in brackets: said by the server, the ledger's page under it.
  const app1 = await ask('아이폰 앱 있어?');
  assert.equal(app1.data[0].absent, '모바일 앱');
  assert.deepEqual(app1.data[0].sources.map((s: { title: string }) => s.title), ['Mira Task에 없는 기능']);
  assert.equal(app1.data[1].text, 'Mira Task에는 모바일 앱이 없습니다. Mira Task는 컴퓨터의 브라우저에서 씁니다.');
  // By a name, ended as asked: what is done instead, and its page, named by its title in the row, under it; the title
  // in brackets not said again in the answer.
  const call1 = await ask('음성 통화 되나요?');
  assert.equal(call1.data[0].absent, '음성 통화');
  assert.deepEqual(call1.data[0].sources.map((s: { title: string }) => s.title), ['Mira Task에 없는 기능', '1:1 대화']);
  assert.equal(call1.data[1].text, 'Mira Task에는 음성 통화가 없습니다. 팀원과는 1:1 대화로 글을 주고받습니다.');
  const copy = await ask('카드를 복사하려면?');
  assert.equal(copy.data[1].text, 'Mira Task에는 카드 복사가 없습니다. 카드의 주소는 복사해 보낼 수 있습니다.');
  // Named by what Mira read it to want, where she read the manual as doing only something near it: by the ledger too.
  const zoom = await ask('줌으로 회의하고 싶어');
  assert.equal(zoom.data[0].absent, '화상회의');
  assert.equal(zoom.data[1].text, 'Mira Task에는 화상회의가 없습니다. 팀원과는 1:1 대화로 글을 주고받습니다.');
  assert.deepEqual(told, [], 'the AI wrote none of them');
  // By the row she names of the ledger, shown it apart, by what it does, where she read the manual as not doing it; not
  // shown it as she reads the question, which it moved for other questions.
  const tablet = await ask('태블릿에서 쓰는 앱 있어?');
  assert.equal(tablet.data[0].absent, '모바일 앱');
  assert.doesNotMatch(readers.at(-1)!, /- 화상회의/);
  assert.match(rows.at(-1)!.system, /# 없는 기능\n- 모바일 앱 \(아이폰, 안드로이드\)\n- 화상회의\n- 음성 통화\n- 카드 복사\n/);
  assert.match(rows.at(-1)!.asked, /# 질문\n태블릿에서 쓰는 앱 있어\?\n\n# 하려는 일 \(질문을 읽은 결과\)\n태블릿에서 쓰는 앱 찾기$/);
  assert.equal(rows.length, 1, 'only where no name of the ledger was met before');
  // Not where she read it as done: what she read it to want is hers, and the manual does it; nor asked which row.
  assert.equal((await ask('카드 링크 보내기')).data[0].absent, undefined);
  assert.equal(rows.length, 1);
  // Nor by a row far from the question by meaning, as surely as she picks it.
  assert.equal((await ask('내 권한 보려면?')).data[0].absent, undefined);
  assert.equal(rows.length, 2, 'asked, and not taken');
  told.length = 0;
  const notes = await ask('회의 내용 남기려면?');
  assert.equal(notes.data[0].absent, undefined);
  assert.equal(told.length, 1);
  told.length = 0;

  // 카드 링크 복사 is not 카드 복사: answered by the AI, from the page of it.
  const link = await ask('카드 링크 복사하려면?');
  assert.equal(link.data[0].absent, undefined);
  assert.equal(link.data[0].sources[0]?.title, '카드 링크와 PDF');
  assert.equal(told.length, 1);

  // Of the work on a board, read so: not of the ledger, though 결제 is in it.
  const board = (await call('POST', '/boards', { name: '결제 개편' })).data;
  const work = await call('POST', `/boards/${board.id}/ask`, { question: '결제 모듈 카드 누가 맡았어?', screen: 'kanban' });
  assert.equal(work.data[0].absent, undefined);
  assert.equal(work.data[0].about, 'work');
  // Nor where it names a card there, though read as of the manual.
  const columns = (await call('GET', `/boards/${board.id}`)).data.columns;
  await call('POST', `/boards/${board.id}/cards`, { title: '결제 모듈 개발', columnId: columns[0].id });
  const named = await call('POST', `/boards/${board.id}/ask`, { question: '결제 모듈 개발 카드는 어떻게 해?', screen: 'kanban' });
  assert.equal(named.data[0].absent, undefined);
  assert.equal((await call('POST', `/boards/${board.id}/ask`, { question: '결제는 어디서 해?', screen: 'kanban' })).data[0].absent, '결제', 'of the manual still, where no card is named');

  // A word of the row she picked, no page's, the row's by meaning: heard, as of '태블릿에서 쓰는 앱 있어?' above, and
  // learned in a second question; found by after without the AI, until taken back.
  const oracle = async () => ((await call('GET', '/ai/oracle')).data.words as { id: number; word: string; title: string }[]).map((w) => ({ ...w }));
  assert.deepEqual(await oracle(), [], 'heard in one question yet');
  await ask('태블릿으로 볼 수 있어?');
  const [tablet2] = await oracle();
  assert.deepEqual([tablet2.word, tablet2.title], ['태블릿', 'Mira Task에 없는 기능 · 모바일 앱']);
  process.env.HELP_READ = 'words';
  try {
    const found = await ask('태블릿 지원돼?');
    assert.equal(found.data[0].absent, '모바일 앱');
    assert.equal(found.data[1].text, 'Mira Task에는 모바일 앱이 없습니다. Mira Task는 컴퓨터의 브라우저에서 씁니다.');
    await call('DELETE', `/ai/oracle/${tablet2.id}`);
    assert.equal((await ask('태블릿 지원돼?')).data[0].absent, undefined, 'taken back');
  } finally {
    delete process.env.HELP_READ;
  }
});
