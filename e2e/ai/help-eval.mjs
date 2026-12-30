// The evaluation of 도움말: asks a real model the questions of scripts/help-eval.json, some after others in one talk, each found three ways, and scores
// the pages found against those that answer it, or against nothing where nothing in Mira Task does what is asked:
//   words  the words and meaning of the question only, as before the AI read questions (0.2.35)
//   map    the AI's reading of the question over the manual's contents only
//   both   the two together, as Help does
// It runs the server itself, with an empty database and the manual written to it, as a member asks.
//
//   LLM_URL=http://localhost:1234/v1 npm run ai-eval:help                  all three ways, with the answers
//   npm run ai-eval:help -- --pages                                       the pages only: no answers, quicker
//   npm run ai-eval:help -- --ways both 슬랙 DM                            one way, the questions with these words
//   LLM_TEMPERATURE=0 LLM_SEED=42 ...                                 every request at one temperature and seed, for A/B runs
//   EVAL_CLOCK=2027-03-10T10:00:00 ... (the default)                   the clock the run starts at, each question a minute on; real for the real one
//
// The scores and the answers go to e2e/.out/ai/help.json and help.md; the ones before stay as help.prev.* to compare.
// First, so that the server reads the clock of the evaluation from the start.
import { clock } from './clock.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app.ts';
import { openDb } from '../../server/db.ts';
import { llmFromEnv } from '../../server/llm.ts';

const args = process.argv.slice(2);
const valueOf = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const WAYS = (valueOf('ways') ?? 'words,map,both').split(',');
const PAGES_ONLY = args.includes('--pages');
const only = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--ways');
const OUT = fileURLToPath(new URL('../.out/ai/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const { questions } = JSON.parse(readFileSync(new URL('../../scripts/help-eval.json', import.meta.url), 'utf8'));
const asked = questions.filter((x) => !only.length || only.some((w) => x.q.includes(w)));

// ---- The server, with the manual, and a member who asks ----

const llm = { ...llmFromEnv(), labelDelay: 36_000_000 };
const db = openDb(':memory:');
// Since when 오메가 records, which the AI is told, by the clock of the evaluation too.
if (clock.isSet) db.prepare("UPDATE settings SET value = ? WHERE key = 'worldSince'").run(new Date().toISOString());
/** Each question asked at a minute of its own, the same in every run. */
let minute = 0;
const app = createApp(db, mkdtempSync(join(tmpdir(), 'mira-help-eval-')), llm);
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
const admin = client();
await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
const { token } = await (await admin('POST', '/invites')).json();
const member = client();
await member('POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-1' });
app.manual.start();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
// The meanings of the pages, which the server makes after it writes them.
const pages = () => db.prepare('SELECT COUNT(*) AS n FROM manual_pages').get().n;
const meant = () => db.prepare('SELECT COUNT(DISTINCT card_id) AS n FROM card_vectors WHERE card_id IN (SELECT card_id FROM manual_pages)').get().n;
for (let i = 0; i < 180 && (!pages() || meant() < pages()); i++) { if (i % 15 === 14) console.log(`뜻을 만드는 중: ${meant()}/${pages()}쪽`); await wait(1000); }
console.log(`사용법 ${pages()}쪽, 뜻 ${meant()}쪽 · ${llm.url} ${llm.model ?? '(자동)'} · 시각 ${clock.said}`);
if (!pages()) throw new Error('사용법이 써지지 않았습니다.');

// ---- Asking ----

/** One question, found one way: the pages, how long finding them took, and the answer unless only pages are asked for. */
async function ask(q, before = []) {
  const started = performance.now();
  const turns = before.flatMap((text) => [{ role: 'me', text }, { role: 'ai', text: '…' }]);
  const res = await member('POST', '/ai/help', { question: q, turns });
  if (!res.ok) return { error: `${res.status} ${(await res.text()).slice(0, 200)}` };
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
      if (!first) { first = part; findMs = performance.now() - started; if (PAGES_ONLY && !part.notFound) { await reader.cancel(); break; } }
      else if (part.text) text += part.text;
      else if (part.error) text += `[오류] ${part.error}`;
    }
    if (PAGES_ONLY && first && !first.notFound) break;
  }
  return {
    sources: (first?.sources ?? []).map((s) => s.title), notFound: !!first?.notFound, understood: first?.understood ?? null, onlyFor: first?.onlyFor ?? null, place: first?.place ?? null,
    findMs: Math.round(findMs), totalMs: Math.round(performance.now() - started), text: text.trim(),
  };
}

/** Whether a question was answered as it should be: by a page that answers it, or with nothing where there is none. */
function scoreOf(x, r) {
  if (r.error) return { top: false, any: false, none: false };
  const saysNone = r.notFound || (!PAGES_ONLY && /^(?:사용법에서 )?(?:찾지 못|찾을 수 없)|(?:사용법에|Mira Task에)[^.]*(?:기능|방법)[은는이가]? 없습니다/.test(r.text.split('\n')[0]));
  if (x.none) return { none: saysNone };
  // What it says of the rights of the one who asks, a member, where the answer was written: in it, or above it on the
  // screen, where the server says whom to ask.
  const notice = r.onlyFor ? (r.onlyFor.includes('admin') ? '서브관리자와 슈퍼관리자가 하는 일입니다.' : '슈퍼관리자가 하는 일입니다.') : '';
  const said = PAGES_ONLY || (!x.says && !x.notSays) ? {} : { rightly: (!x.says || new RegExp(x.says).test(`${notice} ${r.text}`)) && !(x.notSays && new RegExp(x.notSays).test(r.text)) };
  return { top: !r.notFound && x.pages.includes(r.sources[0]), any: !r.notFound && r.sources.some((s) => x.pages.includes(s)), missed: r.notFound, deniesIt: !PAGES_ONLY && !x.deny && saysNone, ...said };
}

const results = [];
for (const way of WAYS) {
  process.env.HELP_READ = way;
  for (const x of asked) {
    clock.minute(++minute);
    const r = await ask(x.q, x.before);
    const s = scoreOf(x, r);
    results.push({ way, q: x.q, expected: x.none ? null : x.pages, ...r, ...s });
    const mark = (x.none ? (s.none ? '○' : '×') : s.top ? '◎' : s.any ? '○' : '×') + (s.rightly === false ? '!' : '') + (s.deniesIt ? '?' : '');
    console.log(`${way.padEnd(5)} ${mark} ${x.before ? `(${x.before.join(' / ')} 다음) ` : ''}${x.q} → ${r.error ?? (r.notFound ? '(찾지 못함)' : r.sources.join(' | '))}${r.understood ? ` · 이해: ${r.understood}` : ''} · ${r.findMs}ms`);
  }
}

// ---- The scores ----

const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : '-');
const quantile = (xs, p) => { const s = xs.toSorted((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
const summary = WAYS.map((way) => {
  const of = results.filter((r) => r.way === way);
  const found = of.filter((r) => r.expected);
  const none = of.filter((r) => !r.expected);
  return {
    way,
    top: pct(found.filter((r) => r.top).length, found.length),
    any: pct(found.filter((r) => r.any).length, found.length),
    missed: found.filter((r) => r.missed).length,
    denied: found.filter((r) => r.deniesIt).length,
    none: pct(none.filter((r) => r.none).length, none.length),
    rights: pct(of.filter((r) => r.rightly).length, of.filter((r) => 'rightly' in r).length),
    findP50: quantile(of.map((r) => r.findMs), 0.5), findP95: quantile(of.map((r) => r.findMs), 0.95),
    ...(!PAGES_ONLY && { totalP50: quantile(of.map((r) => r.totalMs), 0.5), totalP95: quantile(of.map((r) => r.totalMs), 0.95) }),
  };
});
const head = `| 방식 | 1등이 정답 | 3개 안에 정답 | 있는데 못 찾음 | 없는 것을 없다고 |${PAGES_ONLY ? '' : ' 있는데 없다고 | 권한을 맞게 |'} 찾기 p50 / p95 |${PAGES_ONLY ? '' : ' 답까지 p50 / p95 |'}`;
const table = [head, head.replace(/[^|]/g, '-'), ...summary.map((s) =>
  `| ${s.way} | ${s.top} | ${s.any} | ${s.missed} | ${s.none} |${PAGES_ONLY ? '' : ` ${s.denied} | ${s.rights} |`} ${s.findP50} / ${s.findP95}ms |${PAGES_ONLY ? '' : ` ${s.totalP50} / ${s.totalP95}ms |`}`)].join('\n');
console.log(`\n${table}\n(질문 ${asked.length}개: 답이 있는 것 ${asked.filter((x) => !x.none).length}, 없는 것 ${asked.filter((x) => x.none).length})`);

for (const name of ['help.json', 'help.md']) if (existsSync(join(OUT, name))) renameSync(join(OUT, name), join(OUT, name.replace('help.', 'help.prev.')));
writeFileSync(join(OUT, 'help.json'), JSON.stringify({ at: new Date().toISOString(), clock: clock.said, model: llm.model ?? null, pagesOnly: PAGES_ONLY, summary, results }, null, 2));
const md = [`# 도움말 평가 ${new Date().toISOString().slice(0, 16)}`, '', table, '', ...asked.flatMap((x) => [
  `## ${x.before ? `(${x.before.join(' / ')} 다음) ` : ''}${x.q}`, `정답: ${x.none ? '없음' : x.pages.join(' | ')}`, '',
  ...results.filter((r) => r.q === x.q).flatMap((r) => [
    `**${r.way}** ${r.notFound ? '(찾지 못함)' : r.sources.join(' | ')}${r.understood ? ` · 이해: ${r.understood}` : ''}${r.onlyFor ? ` · 화면 알림: ${r.onlyFor.join(',')}만` : ''}`,
    ...(r.text ? ['', r.text, ''] : ['']),
  ]),
])].join('\n');
writeFileSync(join(OUT, 'help.md'), md);
console.log(`\n${join(OUT, 'help.md')}`);
process.exit(0);
