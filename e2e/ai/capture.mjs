// Makes two sets of data, an ordinary one and a large one, and records the request that each AI feature sends the model
// for them: those the server makes, through the fake model, and those the browser makes, with the same code. See check.sh.
import { writeFileSync } from 'node:fs';
import { toPrompt } from '../../web/src/processAi.ts';
import { mondayOf, rowsOf, weeklyFacts, weeklyRequest, weeksFrom } from '../../shared/weekly.ts';
import { today } from '../../shared/format.ts';
import { summaryRequest } from '../../shared/summary.ts';
import { summaryFacts, TASKS } from '../../shared/summaryFacts.ts';

const [, , out, port = '4777', fake = '4666'] = process.argv;
const base = `http://localhost:${port}/api`;
const jar = {};
const call = (who) => async (method, path, data) => {
  const r = await fetch(base + path, { method, headers: { 'x-mira': '1', 'content-type': 'application/json', cookie: jar[who] ?? '' }, body: data && JSON.stringify(data) });
  const set = r.headers.getSetCookie?.() ?? [];
  if (set.length) jar[who] = set.map((s) => s.split(';')[0]).join('; ');
  const text = await r.text();
  if (!r.ok && r.status !== 202) throw new Error(`${method} ${path} ${r.status} ${text.slice(0, 200)}`);
  try { return JSON.parse(text); } catch { return text; }
};
const A = call('a'), B = call('b');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const doc = (text) => ({ type: 'doc', content: text.split('\n\n').map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })) });
const day = (n) => new Date(Date.now() + n * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);

await A('POST', '/setup', { name: '한지우', email: 'a@example.com', password: 'password-1' });
const { token } = await A('POST', '/invites');
await B('POST', '/invites/' + token, { name: '박준호', email: 'b@example.com', password: 'password-1' });
await A('POST', '/agents', { name: 'Mira' });
const users = await A('GET', '/users');
const id = (n) => users.find((u) => u.name === n).id;
const asWho = (userId) => (userId === id('박준호') ? B : A);

/** A board, and a way to add cards to it as whoever is to do them, in the column given. */
async function board(name) {
  const { id: bid } = await A('POST', '/boards', { name });
  const { columns } = await A('GET', `/boards/${bid}`);
  const add = async (title, at, extra = {}, body) => {
    // One that nobody does is written by whoever made it, and then left.
    const nobody = extra.assigneeId === null;
    const c = await A('POST', `/boards/${bid}/cards`, { columnId: columns[0].id, title, ...extra, ...(nobody && { assigneeId: id('한지우') }) });
    const who = asWho(nobody ? id('한지우') : (extra.assigneeId ?? id('한지우')));
    if (body) await who('PATCH', `/cards/${c.id}`, { description: doc(body) });
    if (at >= 1) await who('POST', `/cards/${c.id}/move`, { columnId: columns[1].id });
    if (at >= 2) await who('POST', `/cards/${c.id}/move`, { columnId: columns[2].id });
    if (nobody) await A('PATCH', `/cards/${c.id}`, { assigneeId: null });
    return c.id;
  };
  return { bid, columns, add };
}

// The ordinary one: a few cards, comments and a process that is late.
const small = await board('결제 개편');
const late = await small.add('결제 연동', 1, { assigneeId: id('한지우'), startDate: day(-12), dueDate: day(-3), priority: 'high' }, '카드 결제와 계좌이체를 붙입니다.\n\nPG사는 토스페이먼츠로 정했습니다. 정산은 매주 월요일입니다.');
await small.add('PG 계약', 2, { parentId: late, assigneeId: id('박준호') });
await small.add('결제 API', 0, { parentId: late, assigneeId: id('한지우') });
const icon = await small.add('아이콘 만들기', 1, { assigneeId: id('박준호'), startDate: day(-3), dueDate: day(7) });
await small.add('검색 개선', 0, { assigneeId: id('한지우'), dueDate: day(10) });
await B('POST', `/cards/${late}/comments`, { body: 'PG사 답변이 늦어져 API를 아직 시작 못 했습니다.' });
await B('POST', `/cards/${icon}/comments`, { body: '@한지우 시안 3개 중 1개가 확정되었고 나머지 2개는 아직입니다. 마감까지 7일 남아 예정대로입니다.' });
await B('POST', `/cards/${icon}/comments`, { body: '나머지 시안은 내일 올리겠습니다.' });
await A('PATCH', `/boards/${small.bid}/guide`, { text: doc('결제 관련 카드는 PG사 이름과 정산 주기를 꼭 적습니다.') });
await A('PUT', `/cards/${late}/report-notes/${mondayOf(today())}`, { body: 'PG사 회신을 기다리는 중' });
const { id: pid } = await A('POST', '/processes', { name: '온보딩' });
await A('PATCH', `/processes/${pid}`, { steps: [{ id: 1, title: '서류 접수', note: '', assigneeId: id('박준호'), days: 2, after: [] }, { id: 2, title: '계정 발급', note: '', assigneeId: id('한지우'), days: 1, after: [1] }] });
const { boardId: pb } = await A('POST', `/processes/${pid}/run`, { name: '온보딩 1회차', startDate: day(-10) });
const step1 = (await A('GET', `/boards/${pb}`)).cards.find((c) => c.title === '서류 접수').id;
await A('POST', `/cards/${step1}/comments`, { body: '@박준호 서류가 아직 접수되지 않아 일정이 밀리고 있습니다.' });

// The large one: more cards than fit, long bodies, comments, subtasks, memos and guide.
const LONG = '이 작업은 고객 문의 대응 절차를 정리하고 담당 부서와 처리 기준을 맞추는 일입니다. 접수된 문의는 유형별로 나누고, 답변 기한과 확인 절차를 문서에 남깁니다. ';
const big = await board('고객지원 운영');
const bigIds = [];
for (let i = 1; i <= 140; i++) {
  const who = i % 2 ? id('한지우') : id('박준호');
  bigIds.push(await big.add(`${i}번 고객 문의 처리 절차 정리`, i % 3, { assigneeId: i % 7 ? who : null, startDate: day((i % 12) - 4), dueDate: day((i % 12) + 1), priority: ['low', 'medium', 'high', 'urgent'][i % 4] }, LONG.repeat(10)));
}
const main = bigIds[0];
for (let i = 1; i <= 25; i++) await big.add(`하위 작업 ${i}: 문의 유형 ${i} 정리`, i % 3, { parentId: main, assigneeId: id('한지우') });
for (let i = 1; i <= 40; i++) await (i % 2 ? A : B)('POST', `/cards/${main}/comments`, { body: `${i}번째 의견입니다. ${LONG.repeat(2)}` });
for (const [i, c] of bigIds.slice(0, 60).entries()) await (i % 2 ? B : A)('PUT', `/cards/${c}/report-notes/${mondayOf(today())}`, { body: LONG.repeat(4) }).catch(() => {});
await A('PATCH', `/boards/${big.bid}/guide`, { text: doc(LONG.repeat(25)) });

// What the fake model was asked, from some point on.
const logOf = async () => fetch(`http://localhost:${fake}/log`).then((r) => r.json());
const requests = [];
const keep = (name, { system, prompt }) => requests.push({ name, system, prompt });
/** The first request that something makes. */
async function take(name, act) {
  const n = (await logOf()).length;
  await act();
  for (let i = 0; i < 300; i++) {
    const log = await logOf();
    if (log.length > n) return keep(name, log[n]);
    await wait(100);
  }
  throw new Error(`${name}: AI에게 묻지 않았습니다.`);
}
/** All the requests that something makes until it is quiet, told apart by what each asks. */
async function takeAll(name, act, kinds) {
  const n = (await logOf()).length;
  await act();
  let seen = n, still = 0;
  for (let i = 0; i < 600 && still < 20; i++) {
    await wait(100);
    const length = (await logOf()).length;
    still = length === seen ? still + 1 : 0;
    seen = length;
  }
  const found = new Set();
  for (const e of (await logOf()).slice(n)) {
    const kind = Object.entries(kinds).find(([, test]) => test.test(e.system))?.[0] ?? '?';
    // One of each, the longest: the same request asked again adds nothing.
    const key = `${name}-${kind}`;
    const was = requests.find((r) => r.name === key);
    if (was && was.system.length + was.prompt.length >= e.system.length + e.prompt.length) continue;
    if (was) requests.splice(requests.indexOf(was), 1);
    found.add(key);
    keep(key, e);
  }
  if (!found.size) throw new Error(`${name}: AI에게 묻지 않았습니다.`);
}

/** A summary, as the batch and the page of the board ask for it. */
async function summary(name, boardId, kind) {
  const found = await summaryFacts((path) => A('GET', path.replace(/^\/api/, '')).catch(() => null), id('한지우'), boardId, kind);
  if (!found?.facts) throw new Error(`${name}: 요약할 것이 없습니다.`);
  keep(name, summaryRequest(TASKS[kind], found.facts, found.name));
}

const mine = (await A('GET', '/boards')).find((b) => b.isPersonal).id;
for (const [tag, set, card] of [['보통', small, late], ['큰', big, main]]) {
  await take(`보드 묻기 (${tag})`, () => A('POST', `/boards/${set.bid}/chat`, { question: '늦어진 일은 뭐고 왜 늦었어?', turns: [] }));
  await take(`Mira 댓글 (${tag})`, () => A('POST', `/cards/${card}/comments`, { body: '@Mira 잘 진행되고 있어?' }));
  await wait(1500);
  await summary(`보드 요약 (${tag})`, set.bid, 'board');
  await takeAll(`보드 지침서 (${tag})`, () => A('POST', '/batch/run', { boardId: set.bid }), { 읽기: /뽑는 도우미/, 쓰기: /지침을 쓰는 도우미/ });

  // Made in the browser: the weekly report, and the process AI.
  const data = await A('GET', `/boards/${set.bid}`);
  const weeks = weeksFrom(mondayOf(today()));
  const tables = weeks.map((week, i) => ({ week, rows: rowsOf(data, week, i === 0, null) }));
  const ids = [...new Set(tables.flatMap((t) => t.rows.map((r) => r.card.id)))];
  const notes = ids.length ? await A('GET', `/report-notes?weeks=${weeks.map((w) => w.from)}&ids=${ids}`) : [];
  const memoOf = (card, week) => notes.find((n) => n.cardId === card.id && n.week === week.from)?.body;
  keep(`주간 보고 (${tag})`, weeklyRequest(weeklyFacts(tables, data.columns, users, memoOf, data.board.name), data.board.name));
}
await summary('개인 보드 요약', mine, 'board');
await summary('지연 사유', pb, 'delays');

const me = users.find((u) => u.name === '한지우');
const { SYSTEM } = await import('../../web/src/processAi.ts');
keep('프로세스 AI (새로)', { system: SYSTEM, prompt: toPrompt('신규 입사자 온보딩', [], users, me, [], '신규 입사자 온보딩 절차를 만들어 줘. 담당자는 알아서 나눠') });
const steps = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, title: `${i + 1}단계 업무 처리와 확인`, note: LONG.slice(0, 120), assigneeId: i % 2 ? id('한지우') : null, days: 1 + (i % 4), after: i ? [i] : [] }));
const turns = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'ai' : 'me', text: `${i}번째 대화입니다. ${LONG.repeat(3)}` }));
keep('프로세스 AI (큰)', { system: SYSTEM, prompt: toPrompt('대형 프로세스', steps, users, me, turns, '3단계와 4단계를 동시에 하도록 바꿔 줘') });

writeFileSync(out, JSON.stringify({ users, requests }, null, 1));
console.log(`프롬프트 ${requests.length}개를 모았습니다.`);
