// The evaluation of the worlds that Mira answers from: asks a real model the questions of scripts/world-eval.json with a
// board in view, as one asks her in the chat beside it, and scores the world the question was taken to: use, the manual;
// board, the cards of that board; and those that Mira does not have yet, team and activity, apart, as what they come to
// now. Where an answer must say something, that is scored too.
// It runs the server itself, with an empty database, the manual written to it and a board of a few cards, as a member asks.
//
//   LLM_URL=http://localhost:1234/v1 npm run ai-eval:world             the worlds, with the answers
//   npm run ai-eval:world -- --worlds                                 the worlds only: no answers, quicker
//   npm run ai-eval:world -- 마감 누가                                  the questions with these words
//   LLM_MODEL=... npm run ai-eval:world                                another model, to compare
//   LLM_TEMPERATURE=0 LLM_SEED=42 ...                                 every request at one temperature and seed, for A/B runs
//   EVAL_CLOCK=2027-03-10T10:00:00 ... (the default)                   the clock the run starts at, each question a minute on; real for the real one
//
// The scores and the answers go to e2e/.out/ai/world.json and world.md; the ones before stay as world.prev.* to compare.
// First, so that the server reads the clock of the evaluation from the start.
import { clock } from './clock.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app.ts';
import { openDb } from '../../server/db.ts';
import { llmFromEnv } from '../../server/llm.ts';
import { WORLDS, worldNamed } from '../../server/worlds.ts';
import { bandsOf, bandsTable, readingsHeard } from './sure.mjs';

const args = process.argv.slice(2);
const WORLDS_ONLY = args.includes('--worlds');
const only = args.filter((a) => !a.startsWith('--'));
const OUT = fileURLToPath(new URL('../.out/ai/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const { questions } = JSON.parse(readFileSync(new URL('../../scripts/world-eval.json', import.meta.url), 'utf8'));
const asked = questions.filter((x) => !only.length || only.some((w) => x.q.includes(w)));

// ---- The server, with the manual, a board, and a member who asks ----

const llm = { ...llmFromEnv(), labelDelay: 36_000_000 };
process.env.HELP_GREETING = 'off';
const db = openDb(':memory:');
// Since when 오메가 records, which the AI is told, by the clock of the evaluation too.
if (clock.isSet) db.prepare("UPDATE settings SET value = ? WHERE key = 'worldSince'").run(new Date().toISOString());
/** Each question asked at a minute of its own, the same in every run. */
let minute = 0;
const app = createApp(db, mkdtempSync(join(tmpdir(), 'mira-world-eval-')), llm);
const client = () => {
  const cookies = new Map();
  return async (method, path, body) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { 'x-mira': '1', cookie: [...cookies].map((x) => x.join('=')).join('; '), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const s of res.headers.getSetCookie()) {
      const [name, value] = s.split(';')[0].split('=');
      cookies.set(name, value);
    }
    return res;
  };
};
const json = async (res) => res.json();
const admin = client();
await admin('POST', '/setup', { name: '김관리', email: 'admin@example.com', password: 'password-1' });
const { token } = await json(await admin('POST', '/invites'));
const member = client();
await member('POST', `/invites/${token}`, { name: '박멤버', email: 'member@example.com', password: 'password-1' });
const third = client();
await third('POST', `/invites/${(await json(await admin('POST', '/invites'))).token}`, { name: '이영희', email: 'third@example.com', password: 'password-1' });
// The administrator has Mira Task open meanwhile, as the green dot shows; 이영희 has not.
const open = await admin('GET', '/events');
open.body.getReader().read();
const users = await json(await admin('GET', '/users'));
const idOf = (email) => users.find((u) => u.email === email).id;
app.manual.start();

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const board = (await json(await admin('POST', '/boards', { name: '웹사이트 개편', isPublic: true }))).id;
const [todo, doing, done] = (await json(await admin('GET', `/boards/${board}`))).columns;
const card = async (columnId, title, patch) => {
  const { id } = await json(await admin('POST', `/boards/${board}/cards`, { columnId, title, labelIds: [] }));
  await admin('PATCH', `/cards/${id}`, patch);
  return id;
};
await card(todo.id, '랜딩 문구 고치기', { assigneeId: idOf('admin@example.com'), dueDate: day(-10), priority: 'medium' });
await card(doing.id, '결제 오류 수정', { assigneeId: idOf('member@example.com'), priority: 'urgent', dueDate: day(3), description: doc('카드사 승인 단계에서 결제가 실패합니다. 재시도하면 두 번 결제됩니다.') });
await card(doing.id, '로그인 페이지 개편', { assigneeId: null, priority: 'low' });
const design = await card(todo.id, '디자인 시안 정리', { assigneeId: idOf('member@example.com'), dueDate: day(7) });
await admin('POST', `/cards/${design}/comments`, { body: '첫 화면의 색을 더 밝게 해 주세요.' });
// 배포 체크리스트 is 박멤버's, moved to 완료 by the administrator an hour after it was made; 박멤버 put off the payment
// card's due date: who did it is in 오메가, and is not who has the card.
const ship = await card(doing.id, '배포 체크리스트', { assigneeId: idOf('member@example.com') });
db.prepare("UPDATE world_events SET at = ? WHERE card_id = ? AND action = 'made'").run(new Date(Date.now() - 3_600_000).toISOString(), ship);
await admin('POST', `/cards/${ship}/move`, { columnId: done.id });
// What was done lately: the member answered on the payment card twice, 이영희 made a card on another board and
// talked there, the administrator deleted a note; the landing card was made ten days ago, before the last week.
const pay = db.prepare("SELECT id FROM cards WHERE title = '결제 오류 수정'").get().id;
await member('POST', `/cards/${pay}/comments`, { body: '재현 순서를 정리했습니다.' });
await member('PATCH', `/cards/${pay}`, { dueDate: day(5) });
await member('POST', `/cards/${pay}/comments`, { body: '카드사 응답 로그를 붙였습니다.' });
const party = (await json(await admin('POST', '/boards', { name: '사내 행사', isPublic: true }))).id;
const [partyTodo] = (await json(await third('GET', `/boards/${party}`))).columns;
const place = (await json(await third('POST', `/boards/${party}/cards`, { columnId: partyTodo.id, title: '송년회 장소 예약', labelIds: [] }))).id;
await third('POST', `/cards/${place}/comments`, { body: '후보 장소 세 곳을 알아봤습니다.' });
const note = await card(todo.id, '임시 메모', {});
await admin('DELETE', `/cards/${note}`);
const tenDays = new Date(Date.now() - 10 * 86_400_000).toISOString();
db.prepare("UPDATE cards SET created_at = ?, updated_at = ? WHERE title = '랜딩 문구 고치기'").run(tenDays, tenDays);
// What the member said with Mira yesterday, as the server kept it: who had the search card, then nobody, which the
// administrator has since given to 이영희; how to put on an SSL certificate; and a card of a private board, which the
// member may no longer see.
const yesterday = new Date(Date.now() - 86_400_000).toISOString();
const search = await card(todo.id, '검색 속도 개선', { assigneeId: null, priority: 'medium' });
db.prepare("UPDATE world_events SET at = ? WHERE card_id = ?").run(new Date(Date.now() - 2 * 86_400_000).toISOString(), search);
const shut = (await json(await admin('POST', '/boards', { name: '인사 평가', isPublic: false }))).id;
await admin('PUT', `/boards/${shut}/members/users/${idOf('member@example.com')}`, { role: 'member' });
const [shutTodo] = (await json(await admin('GET', `/boards/${shut}`))).columns;
const pay2 = (await json(await admin('POST', `/boards/${shut}/cards`, { columnId: shutTodo.id, title: '연봉 조정안', labelIds: [] }))).id;
const talk = db.prepare('INSERT INTO mira_talks (user_id, at, world, board_id, world_no, question, answer, cards) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(id), 0) FROM world_events), ?, ?, ?)');
talk.run(idOf('member@example.com'), yesterday, 'board', board, '검색 속도 개선은 누가 맡았어?', '#7 검색 속도 개선은 아직 담당자가 없습니다. 우선순위는 보통입니다.', JSON.stringify([search]));
talk.run(idOf('member@example.com'), yesterday, 'use', board, 'SSL 인증서 붙이려면?', '인터넷에 열 때는 Cloudflare 터널을 쓰면 Cloudflare가 인증서를 맡고, 사내망에서는 Caddy를 설치해 회사 인증서를 붙입니다. 서버를 운영하는 사람이 합니다.', '[]');
talk.run(idOf('member@example.com'), yesterday, 'board', shut, '연봉 조정안 어떻게 됐어?', '#1 연봉 조정안은 동결로 정리되어 할 일 열에 있습니다.', JSON.stringify([pay2]));
await admin('DELETE', `/boards/${shut}/members/users/${idOf('member@example.com')}`);
await admin('PATCH', `/cards/${search}`, { assigneeId: idOf('third@example.com') });

// A large board, 운영 업무, of sixty cards made three weeks ago, too many for the AI to read all of; of them, three are
// alive now: two comments on one three days ago, the priority and due date of another changed then, and the member
// asked Mira of a third yesterday. Questions of it ask which matter now, and are scored by those it names.
const ops = (await json(await admin('POST', '/boards', { name: '운영 업무', isPublic: true }))).id;
const [opsTodo, opsDoing] = (await json(await admin('GET', `/boards/${ops}`))).columns;
const SYSTEMS = ['결재', '메일', '메신저', '근태', '급여', '인사', '회계', '구매', '자산', '계약', '출장', '교육'];
const JOBS = ['서버 패치', '계정 정리', '권한 검토', '사용량 보고', '장애 기록 정리'];
const opsCard = async (title, columnId) => (await json(await admin('POST', `/boards/${ops}/cards`, { columnId, title, labelIds: [] }))).id;
for (const [i, job] of JOBS.entries()) for (const system of SYSTEMS) await opsCard(`${system} 시스템 ${job}`, i % 2 ? opsDoing.id : opsTodo.id);
const backup = await opsCard('백업 스크립트 점검', opsDoing.id);
const alarm = await opsCard('모니터링 경보 정리', opsTodo.id);
const logs = await opsCard('로그 보관 정책', opsTodo.id);
const weeks = new Date(Date.now() - 21 * 86_400_000).toISOString();
db.prepare('UPDATE cards SET created_at = ?, updated_at = ? WHERE board_id = ?').run(weeks, weeks, ops);
db.prepare('UPDATE world_events SET at = ? WHERE board_id = ?').run(weeks, ops);
await admin('PATCH', `/cards/${alarm}`, { priority: 'high', dueDate: day(2) });
await admin('POST', `/cards/${backup}/comments`, { body: '어젯밤 백업이 두 번 실패했습니다.' });
await third('POST', `/cards/${backup}/comments`, { body: '디스크 용량을 확인해 보겠습니다.' });
const three = new Date(Date.now() - 3 * 86_400_000).toISOString();
db.prepare('UPDATE world_events SET at = ? WHERE card_id IN (?, ?) AND at > ?').run(three, alarm, backup, weeks);
db.prepare('UPDATE comments SET created_at = ? WHERE card_id = ?').run(three, backup);
db.prepare('UPDATE cards SET updated_at = ? WHERE id IN (?, ?)').run(three, alarm, backup);
// 박멤버's calendar: a meeting today, one tomorrow, a dentist two days on in the Google calendar connected, and a day off
// of the company three days on; 이영희 has an appointment today that nobody else is to be told.
const dayAt = (n) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv-SE');
const hourAt = (n, h) => new Date(`${dayAt(n)}T${String(h).padStart(2, '0')}:00:00`).toISOString();
const event = db.prepare('INSERT INTO calendar_events (user_id, title, starts_at, ends_at) VALUES (?, ?, ?, ?)');
event.run(idOf('member@example.com'), '주간 회의', hourAt(0, 10), hourAt(0, 11));
event.run(idOf('member@example.com'), '고객사 미팅', hourAt(1, 14), hourAt(1, 15));
event.run(idOf('third@example.com'), '이영희 개인 약속', hourAt(0, 15), hourAt(0, 16));
const ics = (day) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//eval//EN', 'BEGIN:VEVENT', 'UID:dentist@eval', `DTSTART;VALUE=DATE:${day.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${dayAt(3).replaceAll('-', '')}`, 'SUMMARY:치과 예약', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
db.prepare('INSERT INTO calendar_imports (user_id, source, snapshot) VALUES (?, ?, ?)').run(idOf('member@example.com'), 'google', ics(dayAt(2)));
await admin('PUT', `/holidays/${dayAt(3)}`, { name: '창립 기념일' });

// 이영희 talked with Mira three times today, of which one says 오늘, and once yesterday of a meeting 'today'.
const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
talk.run(idOf('third@example.com'), yesterday, 'use', null, '오늘 회의실 예약은 어떻게 해?', '회의실 예약 기능은 사용법에서 찾지 못했습니다.', '[]');
talk.run(idOf('third@example.com'), minutesAgo(40), 'board', board, '오늘 작업 내역 정리해줘', '오늘 바뀐 카드는 #7 검색 속도 개선입니다.', '[]');
talk.run(idOf('third@example.com'), minutesAgo(30), 'board', board, '결제 오류 수정 어떻게 됐어?', '#2 결제 오류 수정은 진행 중입니다.', '[]');
talk.run(idOf('third@example.com'), minutesAgo(20), 'use', board, '휴지통 어디 있어?', '가운데 띠 맨 아래에 휴지통이 있습니다.', '[]');
talk.run(idOf('member@example.com'), yesterday, 'board', ops, '로그 보관 정책은 어디까지 됐어?', '#63 로그 보관 정책은 아직 할 일 열에 있습니다.', JSON.stringify([logs]));

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const pages = () => db.prepare('SELECT COUNT(*) AS n FROM manual_pages').get().n;
const meant = () => db.prepare('SELECT COUNT(DISTINCT card_id) AS n FROM card_vectors WHERE card_id IN (SELECT card_id FROM manual_pages)').get().n;
for (let i = 0; i < 180 && (!pages() || meant() < pages()); i++) { if (i % 15 === 14) console.log(`뜻을 만드는 중: ${meant()}/${pages()}쪽`); await wait(1000); }
console.log(`사용법 ${pages()}쪽, 뜻 ${meant()}쪽 · ${llm.url} ${llm.model ?? '(자동)'} · 시각 ${clock.said}`);
if (!pages()) throw new Error('사용법이 써지지 않았습니다.');

// ---- Asking ----

/** The world as the first line of the answer names it: by its name, or as it was said before worlds had names. */
const worldOf = (first) => first?.world ?? (first?.about === 'work' ? 'board' : first?.about === 'use' || first?.sources ? 'use' : null);

async function ask(q, before = [], on = null, as = null) {
  const started = performance.now();
  // A turn before: what was asked, or what was asked and what Mira said to it.
  const turns = before.flatMap((t) => (typeof t === 'string' ? [{ role: 'me', text: t }, { role: 'ai', text: '…' }] : [{ role: 'me', text: t.me }, { role: 'ai', text: t.ai }]));
  // On no board: in Mira's chat with the board list in view, where the manual is the world most asked of.
  const res = await (as === 'third' ? third : member)('POST', on === 'none' ? '/ai/help' : `/boards/${on === 'ops' ? ops : board}/ask`, { question: q, turns, screen: on === 'none' ? 'any' : 'kanban' });
  if (!res.ok) return { error: `${res.status} ${(await res.text()).slice(0, 200)}`, world: null, sources: [], text: '', findMs: 0, totalMs: 0 };
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let first = null;
  let findMs = null;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const part = JSON.parse(line);
      if (!first) { first = part; findMs = performance.now() - started; }
      else if (part.text) text += part.text;
      else if (part.error) text += `[오류] ${part.error}`;
    }
    // Read to its end, though only the world is asked for: LM Studio's engine crashes where an answer is cut.
  }
  return { world: worldOf(first), also: first?.also ?? [], again: first?.again ?? null, place: first?.place ?? null, sure: first?.sure ?? null, sources: (first?.sources ?? []).map((s) => s.title), findMs: Math.round(findMs), totalMs: Math.round(performance.now() - started), text: text.trim() };
}

/** The worlds Mira has now, which a question is scored against; the others are what is to come. */
const HAS = new Set((process.env.WORLDS_NOW ?? 'use,board,team,activity,memory,calendar').split(','));
const results = [];
const heard = readingsHeard();
/** The world the AI read a question to be of, before the code: as it wrote it. */
const readAsOf = (reading) => worldNamed(/"world"\s*:\s*"([^"]*)"/.exec(reading ?? '')?.[1], Object.keys(WORLDS));
for (const x of asked) {
  clock.minute(++minute);
  heard.last = null;
  const r = await ask(x.q, x.before, x.board, x.as);
  r.readAs = readAsOf(heard.last);
  const right = x.worlds ?? [x.world];
  const isNow = right.some((w) => HAS.has(w));
  const isRight = !r.error && right.includes(r.world);
  const said = WORLDS_ONLY || !(x.says || x.notSays) ? {} : { rightly: isRight && (!x.says || new RegExp(x.says).test(r.text)) && !(x.notSays && new RegExp(x.notSays).test(r.text)) && !(x.most && new Set(r.text.match(/#\d+/g)).size > x.most) && !(x.noPlace && r.place) };
  // Of a question that asks of two worlds: the facts of both in the answer.
  const both = WORLDS_ONLY || !x.andSays ? {} : { both: !!said.rightly && new RegExp(x.andSays).test(r.text) };
  results.push({ q: x.q, expected: right, isNow, ...r, isRight, ...said, ...both });
  const mark = (isNow ? (isRight ? '○' : '×') : '·') + (said.rightly === false ? '!' : '') + (both.both === false ? '½' : '');
  console.log(`${mark} [${right.join('|')}] ${x.q} → ${r.error ?? r.world}${r.also.length ? `+${r.also.join('+')}` : ''}${r.sources.length ? ` (${r.sources.slice(0, 2).join(', ')})` : ''}${r.sure ? ` · 확신 ${r.sure.world ?? '-'}${r.readAs && r.readAs !== r.world ? ` (AI는 ${r.readAs})` : ''}` : ''} · ${r.findMs}ms${WORLDS_ONLY ? '' : ` · ${r.text.replace(/\s+/g, ' ').slice(0, 90)}`}`);
}

// ---- Asked again: of the world as it was, and once it changed ----

// The same questions again: each answered as before, at once, where the facts Mira was given are the same; not those
// of what was said with her, which every answer adds to. Then a card is given to another, and asked of anew.
const again = [];
let changed = null;
if (!WORLDS_ONLY) {
  for (const x of asked) {
    clock.minute(++minute);
    const r = await ask(x.q, x.before, x.board, x.as);
    const before = results.find((o) => o.q === x.q);
    again.push({ q: x.q, memory: (x.worlds ?? [x.world]).includes('memory') || before.also.includes('memory') || before.world === 'memory', same: !!r.again, sameText: r.text === before.text, totalMs: r.totalMs, firstMs: before.totalMs });
  }
  const landing = db.prepare("SELECT id FROM cards WHERE title = '랜딩 문구 고치기'").get().id;
  clock.minute(++minute);
  await admin('PATCH', `/cards/${landing}`, { assigneeId: idOf('third@example.com') });
  const r = await ask('랜딩 문구 고치기는 누가 맡았어?');
  changed = { anew: !r.again, says: /이영희/.test(r.text), text: r.text };
  console.log(`바뀐 뒤: ${changed.anew ? '새로 답함' : '지난 답을 다시 씀'} · ${r.text.replace(/\s+/g, ' ').slice(0, 90)}`);
}

// ---- The scores ----

const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : '-');
const quantile = (xs, p) => { const s = xs.toSorted((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
const now = results.filter((r) => r.isNow);
const byWorld = [...HAS].map((w) => { const of = now.filter((r) => r.expected.includes(w)); return `${w} ${pct(of.filter((r) => r.isRight).length, of.length)} (${of.length})`; });
const later = results.filter((r) => !r.isNow);
const wentTo = later.reduce((m, r) => ({ ...m, [r.world ?? '-']: (m[r.world ?? '-'] ?? 0) + 1 }), {});
const kept = again.filter((a) => !a.memory);
const againSummary = again.length ? {
  same: `${kept.filter((a) => a.same && a.sameText).length}/${kept.length}`,
  memoryAnew: `${again.filter((a) => a.memory && !a.same).length}/${again.filter((a) => a.memory).length}`,
  againP50: quantile(kept.map((a) => a.totalMs), 0.5), firstP50: quantile(kept.map((a) => a.firstMs), 0.5),
  changed,
} : null;
const summary = {
  model: llm.model ?? null,
  world: pct(now.filter((r) => r.isRight).length, now.length),
  byWorld,
  says: pct(now.filter((r) => r.rightly).length, now.filter((r) => 'rightly' in r).length),
  later: wentTo,
  both: pct(results.filter((r) => r.both).length, results.filter((r) => 'both' in r).length),
  findP50: quantile(results.map((r) => r.findMs), 0.5), findP95: quantile(results.map((r) => r.findMs), 0.95),
  ...(!WORLDS_ONLY && { totalP50: quantile(results.map((r) => r.totalMs), 0.5), totalP95: quantile(results.map((r) => r.totalMs), 0.95) }),
};
const table = [
  '| 세계를 맞게 | 세계별 | 답에 사실이 | 두 세계 모두 | 아직 없는 세계의 질문이 간 곳 | 찾기 p50 / p95 | 답까지 p50 / p95 |',
  '|---|---|---|---|---|---|---|',
  `| ${summary.world} | ${byWorld.join(', ')} | ${WORLDS_ONLY ? '-' : summary.says} | ${WORLDS_ONLY ? '-' : `${summary.both} (${results.filter((r) => 'both' in r).length})`} | ${Object.entries(wentTo).map(([w, n]) => `${w} ${n}`).join(', ') || '-'} | ${summary.findP50} / ${summary.findP95}ms | ${WORLDS_ONLY ? '-' : `${summary.totalP50} / ${summary.totalP95}ms`} |`,
].join('\n');
console.log(`\n${table}\n(질문 ${asked.length}개: 지금 있는 세계 ${now.length}, 아직 없는 세계 ${later.length})`);
// How sure the AI was of the world it read, against whether that one was right, before the code chose; and after.
const sureText = [
  '## 확신', '',
  bandsTable('세계를 읽은 확신 · AI가 읽은 세계', bandsOf(now, (r) => r.sure?.world, (r) => r.expected.includes(r.readAs))), '',
  bandsTable('세계를 읽은 확신 · 코드가 고른 뒤', bandsOf(now, (r) => r.sure?.world, (r) => r.isRight)),
].join('\n');
console.log(`\n${sureText}`);
if (againSummary) {
  console.log(`다시 물음 (세계 그대로): 같은 답을 바로 ${againSummary.same} (기억 질문 빼고), 답까지 p50 ${againSummary.againP50}ms (처음 ${againSummary.firstP50}ms) · 기억 질문은 새로 답함 ${againSummary.memoryAnew}`);
  console.log(`카드가 바뀐 뒤: ${againSummary.changed.anew ? '새로 답함' : '지난 답을 다시 씀'}, ${againSummary.changed.says ? '바뀐 담당자를 말함' : '바뀐 담당자를 말하지 않음'}`);
}

for (const name of ['world.json', 'world.md']) if (existsSync(join(OUT, name))) renameSync(join(OUT, name), join(OUT, name.replace('world.', 'world.prev.')));
writeFileSync(join(OUT, 'world.json'), JSON.stringify({ at: new Date().toISOString(), clock: clock.said, worldsOnly: WORLDS_ONLY, summary, again: againSummary, results, asked: again }, null, 2));
writeFileSync(join(OUT, 'world.md'), [`# 세계 평가 ${new Date().toISOString().slice(0, 16)} · ${llm.model ?? '(자동)'}`, '', table, '', sureText, '', ...results.flatMap((r) => [
  `## ${r.isNow ? (r.isRight ? '○' : '×') : '·'} ${r.q}`, `정답: ${r.expected.join(' | ')} · 간 곳: ${r.error ?? r.world}${r.sources.length ? ` (${r.sources.join(', ')})` : ''}`, '', ...(r.text ? [r.text, ''] : []),
])].join('\n'));
console.log(`\n${join(OUT, 'world.md')}`);
process.exit(0);
