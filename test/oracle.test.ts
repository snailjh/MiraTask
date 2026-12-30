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
import { HELP_READ_SYSTEM } from '../server/help.ts';
import { wordsToLearn } from '../server/oracle.ts';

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
