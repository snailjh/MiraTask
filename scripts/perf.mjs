// How fast Mira Task is on this computer: a server of its own with empty data, filled with a team, boards, cards and
// comments, then asked one request at a time, by many people at once, with live connections open, and backed up.
// Nothing else is touched, and all of it goes away at the end. Run `npm run build` first.
//   npm run perf
//   USERS=30 BOARDS=50 CARDS=1000 LOADS=10,50 npm run perf     # more data, fewer rounds
//   PROF=/some/folder npm run perf                             # and a CPU profile of the server there
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const WORK = mkdtempSync(join(tmpdir(), 'mira-perf-'));
const APP = new URL('..', import.meta.url).pathname;
const PORT = Number(process.env.PORT ?? 4598);
const BASE = `http://127.0.0.1:${PORT}`;
const USERS = Number(process.env.USERS ?? 30);
const BOARDS = Number(process.env.BOARDS ?? 20);
const CARDS = Number(process.env.CARDS ?? 500); // per board
const COMMENTS = Number(process.env.COMMENTS ?? 2); // per card, on a part of them
const STREAMS = Number(process.env.STREAMS ?? 200);
const DATA = join(WORK, 'data');
mkdirSync(DATA, { recursive: true });

// ---- server
const server = spawn('node', [...(process.env.PROF ? ['--cpu-prof', '--cpu-prof-dir', process.env.PROF] : []), 'server/main.ts'], {
  cwd: APP,
  env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, HELP_GREETING: 'off', UPDATE_CHECK: 'off', LLM_URL: 'http://127.0.0.1:9', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));
const stop = () => {
  try { server.kill('SIGTERM'); } catch {}
  rmSync(WORK, { recursive: true, force: true });
};
process.on('exit', stop);
for (let i = 0; ; i++) {
  try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {}
  if (i > 100) throw new Error('server did not start\n' + log);
  await new Promise((r) => setTimeout(r, 100));
}

/** CPU and memory of the server process, sampled. */
const samples = [];
const sampler = setInterval(() => {
  try {
    const [rss, cpu] = execFileSync('ps', ['-o', 'rss=,%cpu=', '-p', String(server.pid)]).toString().trim().split(/\s+/).map(Number);
    samples.push({ at: Date.now(), rss: rss / 1024, cpu });
  } catch {}
}, 250);
const window = (from, to) => {
  const s = samples.filter((x) => x.at >= from && x.at <= to);
  return s.length ? { rssMax: Math.max(...s.map((x) => x.rss)), cpuAvg: s.reduce((n, x) => n + x.cpu, 0) / s.length, cpuMax: Math.max(...s.map((x) => x.cpu)) } : null;
};

// ---- clients
function client() {
  const cookies = new Map();
  const call = async (method, path, body) => {
    const t = performance.now();
    const res = await fetch(BASE + '/api' + path, {
      method,
      headers: { 'x-mira': '1', cookie: [...cookies].map((x) => x.join('=')).join('; '), ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const set of res.headers.getSetCookie()) {
      const [name, value] = set.split(';')[0].split('=');
      if (value) cookies.set(name, value);
    }
    const text = await res.text();
    const ms = performance.now() - t;
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { status: res.status, data, ms, bytes: text.length };
  };
  call.cookie = () => [...cookies].map((x) => x.join('=')).join('; ');
  return call;
}
const must = async (p, what) => {
  const r = await p;
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data)}`);
  return r;
};
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN;
};
const f = (n) => (Number.isFinite(n) ? n.toFixed(1) : '-');
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];

// ---- seed
const t0 = Date.now();
const password = randomBytes(9).toString('base64url');
const admin = client();
await must(admin('POST', '/setup', { name: '관리자', email: 'perf-admin@example.com', password }), 'setup');
const people = [admin];
for (let i = 1; i < USERS; i++) {
  const { data } = await must(admin('POST', '/invites', {}), 'invite');
  const c = client();
  await must(c('POST', `/invites/${data.token}`, { name: `팀원${i}`, email: `perf-${i}@example.com`, password }), 'join');
  people.push(c);
}
const ids = [];
for (const c of people) ids.push((await c('GET', '/me')).data.user.id);
const boards = [];
const words = ['로그인', '결제', '알림', '검색', '화면', '배포', '서버', '버그', '디자인', '문서', '회의', '고객', '데이터', '보고서', '일정'];
let cardCount = 0;
const seedStart = Date.now();
for (let b = 0; b < BOARDS; b++) {
  const { data } = await must(admin('POST', '/boards', { name: `보드 ${b + 1}`, isPublic: true }), 'board');
  const detail = (await admin('GET', `/boards/${data.id}`)).data;
  const columns = detail.columns.map((k) => k.id);
  const cards = [];
  const mine = people.map(() => []);
  // Many writers at once, as a team would.
  const queue = Array.from({ length: CARDS }, (_, i) => i);
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let i; (i = queue.shift()) !== undefined;) {
      const a = Math.floor(Math.random() * people.length);
      const who = people[a];
      const due = new Date(Date.now() + (Math.random() * 60 - 20) * 864e5).toISOString().slice(0, 10);
      const r = await must(who('POST', `/boards/${data.id}/cards`, {
        columnId: columns[i % columns.length], title: `${pick(words)} ${pick(words)} 작업 ${i}`, dueDate: i % 3 ? due : null, assigneeId: ids[a], priority: pick(['low', 'medium', 'high']),
      }), 'card');
      cards.push(r.data.id);
      mine[a].push(r.data.id);
      cardCount++;
      if (i % 4 === 0) for (let k = 0; k < COMMENTS; k++) await must(who('POST', `/cards/${r.data.id}/comments`, { body: `${pick(words)} 확인 부탁드립니다. ${'내용 '.repeat(20)}` }), 'comment');
    }
  }));
  boards.push({ id: data.id, columns, cards, mine });
}
const seedMs = Date.now() - seedStart;
console.log(`\n# 시험 데이터\n계정 ${USERS} · 보드 ${BOARDS} · 카드 ${cardCount} · 댓글 약 ${Math.round(cardCount / 4) * COMMENTS} · 넣는 데 ${(seedMs / 1000).toFixed(1)}초 (카드 1장 평균 ${f(seedMs / cardCount)}ms, 8명 동시)`);
console.log(`DB ${(statSync(join(DATA, 'mira.db')).size / 1024 ** 2).toFixed(1)} MB`);

// ---- single requests, one at a time
const reads = {
  '첫 화면 /me': () => ['GET', '/me'],
  '보드 목록': () => ['GET', '/boards'],
  [`보드 열기 (카드 ${CARDS}장)`]: () => ['GET', `/boards/${pick(boards).id}`],
  '카드 열기': () => ['GET', `/cards/${pick(pick(boards).cards)}`],
  '검색 (단어)': () => ['GET', `/search?q=${encodeURIComponent(pick(words))}`],
  '검색 (두 단어)': () => ['GET', `/search?q=${encodeURIComponent(`${pick(words)} ${pick(words)}`)}`],
  '알림': () => ['GET', '/notices'],
  '사용자 목록': () => ['GET', '/users'],
};
console.log('\n# 혼자 쓸 때 (요청 하나씩, 각 100번)\n| 무엇 | p50 ms | p95 ms | 최대 ms | 응답 크기 |\n|---|---|---|---|---|');
for (const [name, make] of Object.entries(reads)) {
  const ms = [];
  let bytes = 0;
  for (let i = 0; i < 100; i++) {
    const r = await must(pick(people)(...make()), name);
    ms.push(r.ms);
    bytes = r.bytes;
  }
  console.log(`| ${name} | ${f(pct(ms, 50))} | ${f(pct(ms, 95))} | ${f(Math.max(...ms))} | ${(bytes / 1024).toFixed(0)} KB |`);
}

// ---- SSE: connections that stay open, and how long a change takes to reach them
async function openStream(c) {
  const ctrl = new AbortController();
  const res = await fetch(BASE + '/api/events', { headers: { cookie: c.cookie() }, signal: ctrl.signal });
  const reader = res.body.getReader();
  const stream = { ctrl, waiters: [] };
  (async () => {
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = dec.decode(value);
        if (text.includes('data:')) for (const w of stream.waiters.splice(0)) w(performance.now());
      }
    } catch {}
  })();
  return stream;
}

// ---- load: virtual users, each doing what someone at work does, without pause
async function load(n, seconds, streams = []) {
  const stats = new Map();
  const add = (k, r) => {
    const s = stats.get(k) ?? { ms: [], errors: 0 };
    s.ms.push(r.ms);
    if (r.status >= 400) { s.errors++; s.why ??= new Map(); const w = `${r.status} ${r.data?.error ?? ''}`; s.why.set(w, (s.why.get(w) ?? 0) + 1); }
    stats.set(k, s);
  };
  const end = Date.now() + seconds * 1000;
  const from = Date.now();
  const used = process.cpuUsage();
  let total = 0;
  await Promise.all(Array.from({ length: n }, async (_, v) => {
    const me = v % people.length;
    const c = people[me];
    while (Date.now() < end) {
      const b = pick(boards);
      const roll = Math.random();
      let r, kind;
      if (roll < 0.30) { kind = '보드 열기'; r = await c('GET', `/boards/${b.id}`); }
      else if (roll < 0.55) { kind = '카드 열기'; r = await c('GET', `/cards/${pick(b.cards)}`); }
      else if (roll < 0.65) { kind = '검색'; r = await c('GET', `/search?q=${encodeURIComponent(pick(words))}`); }
      else if (roll < 0.72) { kind = '보드 목록/알림'; r = await c('GET', Math.random() < 0.5 ? '/boards' : '/notices'); }
      else if (roll < 0.84) { kind = '카드 옮기기'; r = await c('POST', `/cards/${pick(b.mine[me])}/move`, { columnId: pick(b.columns), afterId: null, beforeId: null }); }
      else if (roll < 0.92) { kind = '카드 고치기'; r = await c('PATCH', `/cards/${pick(b.mine[me])}`, { title: `${pick(words)} 고친 작업 ${Date.now() % 10000}` }); }
      else if (roll < 0.97) { kind = '댓글'; r = await c('POST', `/cards/${pick(b.cards)}/comments`, { body: `${pick(words)} 확인했습니다` }); }
      else { kind = '카드 만들기'; r = await c('POST', `/boards/${b.id}/cards`, { columnId: b.columns[0], title: `새 작업 ${Date.now() % 100000}` }); if (r.status < 300) b.cards.push(r.data.id); }
      add(kind, r);
      add('전체', r);
      total++;
    }
  }));
  const to = Date.now();
  const { user, system } = process.cpuUsage(used);
  return { stats, total, rps: total / ((to - from) / 1000), res: window(from, to), client: (100 * (user + system) / 1000) / (to - from) };
}
const show = (title, r) => {
  console.log(`\n# ${title}\n초당 ${r.rps.toFixed(0)}건 처리 · 서버 CPU 평균 ${f(r.res?.cpuAvg)}% (최대 ${f(r.res?.cpuMax)}%) · 메모리 최대 ${f(r.res?.rssMax)} MB · 시험하는 쪽 CPU ${f(r.client)}%`);
  console.log('| 무엇 | 건수 | p50 ms | p95 ms | p99 ms | 오류 |\n|---|---|---|---|---|---|');
  for (const [k, s] of [...r.stats].sort((a, b) => (a[0] === '전체' ? -1 : b[0] === '전체' ? 1 : b[1].ms.length - a[1].ms.length))) {
    console.log(`| ${k} | ${s.ms.length} | ${f(pct(s.ms, 50))} | ${f(pct(s.ms, 95))} | ${f(pct(s.ms, 99))} | ${s.errors} |`);
  }
  for (const [k, s] of r.stats) if (k !== '전체' && s.why) console.log(`  오류 ${k}: ${[...s.why].map(([w, n]) => `${w} ×${n}`).join(', ')}`);
};
for (const n of (process.env.LOADS ?? "10,50,100").split(",").map(Number)) show(`동시 ${n}명이 쉬지 않고 쓸 때 (15초)`, await load(n, 15));

// ---- SSE fan-out
const streams = [];
for (let i = 0; i < STREAMS; i++) streams.push(await openStream(people[i % people.length]));
await new Promise((r) => setTimeout(r, 1000));
const fanout = [];
for (let i = 0; i < 20; i++) {
  const got = streams.map((s) => new Promise((done) => s.waiters.push(done)));
  const t = performance.now();
  const b = pick(boards);
  await admin('PATCH', `/cards/${pick(b.cards)}`, { title: `실시간 ${i}` });
  const times = await Promise.race([Promise.all(got), new Promise((r) => setTimeout(() => r(null), 5000))]);
  if (times) fanout.push(Math.max(...times) - t);
  await new Promise((r) => setTimeout(r, 200));
}
console.log(`\n# 실시간 연결 ${STREAMS}개를 열어 둔 채\n카드 하나를 고친 뒤 ${STREAMS}개 모두에 알림이 닿기까지: p50 ${f(pct(fanout, 50))}ms · 최대 ${f(Math.max(...fanout))}ms (20번 중 ${fanout.length}번 모두 받음)`);
show(`실시간 연결 ${STREAMS}개 + 동시 50명 (15초)`, await load(50, 15));
for (const s of streams) s.ctrl.abort();

// ---- backup
const bt = Date.now();
await must(admin('POST', '/backups'), 'backup');
const bdir = join(DATA, 'backups');
console.log(`\n# 백업\n지금 백업 ${((Date.now() - bt) / 1000).toFixed(2)}초 · 백업 수 ${readdirSync(bdir).filter((x) => x.endsWith('.db')).length}`);
console.log(`\n전체 ${((Date.now() - t0) / 1000).toFixed(0)}초`);
const errs = log.split('\n').filter((l) => /error|Error|실패/.test(l));
if (errs.length) console.log(`\n서버 기록의 오류 ${errs.length}줄:\n${[...new Set(errs)].slice(0, 10).join('\n')}`);
clearInterval(sampler);
// It stops once what is under way is done, and only then can its data go.
const exited = new Promise((done) => server.once('exit', done));
server.kill('SIGTERM');
await Promise.race([exited, new Promise((done) => setTimeout(done, 15_000))]);
stop();
process.exit(0);
