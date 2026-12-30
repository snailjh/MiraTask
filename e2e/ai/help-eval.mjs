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
//   npm run ai-eval:help -- --learn                                       the oracle learns first, by scripts/oracle-eval.json, and is checked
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
import { bandsOf, bandsTable, hasOf, readingsHeard } from './sure.mjs';

const args = process.argv.slice(2);
const valueOf = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const WAYS = (valueOf('ways') ?? 'words,map,both').split(',');
const PAGES_ONLY = args.includes('--pages');
const LEARN = args.includes('--learn');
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
      // Read to its end, though only the pages are asked for: LM Studio's engine crashes where an answer is cut while it
      // writes, and the questions after it are read by no AI till it is up again.
      if (!first) { first = part; findMs = performance.now() - started; }
      else if (part.text) text += part.text;
      else if (part.error) text += `[오류] ${part.error}`;
    }
  }
  return {
    sources: (first?.sources ?? []).map((s) => s.title), notFound: !!first?.notFound, absent: first?.absent ?? null, understood: first?.understood ?? null, onlyFor: first?.onlyFor ?? null, place: first?.place ?? null, sure: first?.sure ?? null,
    findMs: Math.round(findMs), totalMs: Math.round(performance.now() - started), text: text.trim(),
  };
}

/** The page of the manual that lists what Mira Task does not do (server/oracle.ts, ABSENT_PAGE). */
const LEDGER = 'Mira Task에 없는 기능';

/** Whether a question was answered as it should be: by a page that answers it, or with nothing where there is none. */
function scoreOf(x, r) {
  if (r.error) return { top: false, any: false, none: false };
  // Said by the server from the ledger of what is not, or found first, the ledger's page, which the answer reads.
  const saysNone = r.notFound || !!r.absent || r.sources[0] === LEDGER || (!PAGES_ONLY && /^(?:사용법에서 )?(?:찾지 못|찾을 수 없)|(?:사용법에|Mira Task에)[^.]*(?:기능|방법)[은는이가]? 없습니다/.test(r.text.split('\n')[0]));
  if (x.none) return { none: saysNone };
  // What it says of the rights of the one who asks, a member, where the answer was written: in it, or above it on the
  // screen, where the server says whom to ask.
  const notice = r.onlyFor ? (r.onlyFor.includes('admin') ? '서브관리자와 슈퍼관리자가 하는 일입니다.' : '슈퍼관리자가 하는 일입니다.') : '';
  const said = PAGES_ONLY || (!x.says && !x.notSays) ? {} : { rightly: (!x.says || new RegExp(x.says).test(`${notice} ${r.text}`)) && !(x.notSays && new RegExp(x.notSays).test(r.text)) };
  return { top: !r.notFound && x.pages.includes(r.sources[0]), any: !r.notFound && r.sources.some((s) => x.pages.includes(s)), missed: r.notFound, deniesIt: !PAGES_ONLY && !x.deny && saysNone, ...said };
}

const heard = readingsHeard();

// ---- What the oracle learns, first, where asked to ----

/** The first page found for a question, one way. */
const firstFound = async (q, way) => { process.env.HELP_READ = way; heard.last = null; clock.minute(++minute); const r = await ask(q); return r.notFound ? null : r.sources[0] ?? null; };
let learnText = '';
if (LEARN) {
  const { groups } = JSON.parse(readFileSync(new URL('../../scripts/oracle-eval.json', import.meta.url), 'utf8'));
  const tests = groups.flatMap((g) => g.test.map((q) => ({ q, pages: g.pages })));
  // Before, by words only: asked both ways, a test question would teach too.
  const before = [];
  for (const t of tests) before.push({ ...t, words: await firstFound(t.q, 'words') });
  // Each question taught, as Mira read it and the search found it: what the oracle is told.
  const taughtRows = [];
  for (const g of groups) for (const q of g.teach) {
    process.env.HELP_READ = 'both'; heard.last = null; heard.failed = null; clock.minute(++minute);
    const r = await ask(q);
    const said = /"pages"\s*:\s*\[\s*(?:\{\s*"title"\s*:\s*)?"([^"]*)"/.exec(heard.last ?? '')?.[1] ?? '';
    taughtRows.push(`- ${q}: 미라 ${said.split(': ')[0] || '(없음)'} (확신 ${r.sure?.page ?? '-'}, ${hasOf(heard.last) ?? '-'} ${r.sure?.has ?? '-'}) · 찾은 1등 ${r.notFound ? '(찾지 못함)' : r.sources[0] ?? '(없음)'}${heard.failed ? ` · 읽기 실패: ${heard.failed.slice(0, 120)}` : ''}`);
  }
  // Of a page, by its title; of a row of the ledger of what is not, by the ledger's title and the row's name.
  const titled = `SELECT o.word, c.title || CASE WHEN instr(o.slug, '#') > 0 THEN ' · ' || substr(o.slug, instr(o.slug, '#') + 1) ELSE '' END AS title, o.heard, o.learned_at, o.refused_at
    FROM oracle_words o JOIN manual_pages m ON m.slug = CASE WHEN instr(o.slug, '#') > 0 THEN substr(o.slug, 1, instr(o.slug, '#') - 1) ELSE o.slug END JOIN cards c ON c.id = m.card_id`;
  const allHeard = db.prepare(`${titled} ORDER BY o.id`).all()
    .map((w) => `${w.word} → ${w.title} (${JSON.parse(w.heard).length}번${w.learned_at ? ', 배움' : ''})`);
  const words = db.prepare(`${titled} WHERE o.learned_at IS NOT NULL AND o.refused_at IS NULL ORDER BY o.id`).all();
  const heardOnce = db.prepare('SELECT COUNT(*) AS n FROM oracle_words WHERE learned_at IS NULL').get().n;
  // Right where a group allows the page for the word; wrong otherwise, as a word of what Mira Task does not do.
  const judged = words.map((w) => { const g = groups.find((x) => x.word === w.word); return { ...w, right: !!g?.pages.includes(w.title), of: g ? 'group' : 'other' }; });
  const after = [];
  for (const t of tests) after.push({ ...t, words: await firstFound(t.q, 'words'), both: await firstFound(t.q, 'both') });
  const hit = (rows, way) => rows.filter((r) => r.pages.includes(r[way])).length;
  learnText = [
    '## 오라클이 배운 말', '',
    ...judged.map((w) => `- ${w.right ? '○' : '×'} ${w.word} → ${w.title}`),
    ...(judged.length ? [] : ['- (없음)']),
    `배운 말 ${judged.length}개, 맞게 ${judged.filter((w) => w.right).length}, 틀리게 ${judged.filter((w) => !w.right).length} · 한 번만 들은 말 ${heardOnce}개`,
    '',
    `들은 말: ${allHeard.join(', ') || '(없음)'}`,
    '', '배운 질문', ...taughtRows, '',
    `시험 질문 ${tests.length}개, 첫 페이지가 정답: 단어로만 ${hit(before, 'words')} → ${hit(after, 'words')}, 배운 뒤 함께 ${hit(after, 'both')}`,
    ...after.map((t, i) => `- ${t.q}: 단어로만 ${before[i].words ?? '(없음)'} → ${t.words ?? '(없음)'} · 배운 뒤 함께 ${t.both ?? '(없음)'}`),
  ].join('\n');
  console.log(`${learnText}\n`);
}

const results = [];
for (const way of WAYS) {
  process.env.HELP_READ = way;
  for (const x of asked) {
    clock.minute(++minute);
    heard.last = null;
    heard.near = null;
    heard.ledger = null;
    const r = await ask(x.q, x.before);
    r.reading = heard.last;
    r.near = heard.near;
    r.ledgerBy = heard.ledger?.by ?? null;
    const s = scoreOf(x, r);
    results.push({ way, q: x.q, expected: x.none ? null : x.pages, ...r, ...s });
    const mark = (x.none ? (s.none ? '○' : '×') : s.top ? '◎' : s.any ? '○' : '×') + (s.rightly === false ? '!' : '') + (s.deniesIt ? '?' : '');
    console.log(`${way.padEnd(5)} ${mark} ${x.before ? `(${x.before.join(' / ')} 다음) ` : ''}${x.q} → ${r.error ?? (r.notFound ? '(찾지 못함)' : r.sources.join(' | '))}${r.absent ? ` · 장부(${{ reading: '뜻', pick: '고름' }[r.ledgerBy] ?? '낱말'}): ${r.absent} 없음` : ''}${r.understood ? ` · 이해: ${r.understood}` : ''}${r.sure ? ` · 확신 ${r.sure.page ?? '-'}/${hasOf(r.reading) ?? '-'} ${r.sure.has ?? '-'}` : ''} · ${r.findMs}ms`);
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
// What the ledger of what is not said, and how: by the server, of a name in it, or found first by the question's words
// and meaning, its page; and of what Mira Task does, where it said so wrongly.
const ledgerText = WAYS.map((way) => {
  const of = results.filter((r) => r.way === way);
  const by = (rs) => `질문의 낱말로 ${rs.filter((r) => r.ledgerBy === 'question').length}, 미라가 읽은 뜻으로 ${rs.filter((r) => r.ledgerBy === 'reading').length}, 미라가 고른 줄로 ${rs.filter((r) => r.ledgerBy === 'pick').length}, 페이지 1등 ${rs.filter((r) => !r.absent && r.sources[0] === LEDGER).length}`;
  const wrong = of.filter((r) => r.expected && (r.absent || r.sources[0] === LEDGER)).map((r) => r.q);
  return `${way} 없는 기능 장부: 없는 것 ${of.filter((r) => !r.expected).length}개 중 ${by(of.filter((r) => !r.expected))} · 있는 것을 장부로 ${wrong.length}개${wrong.length ? ` (${wrong.join(', ')})` : ''}`;
}).join('\n');
console.log(ledgerText);

// How sure the AI was, against whether it was right, of the way that reads the questions.
/** The first page the AI wrote, as it wrote it: its title, and at times what it is for after it. */
const firstOf = (reading) => /"pages"\s*:\s*\[\s*(?:\{\s*"title"\s*:\s*)?"([^"]*)"/.exec(reading ?? '')?.[1] ?? null;
const sureWay = WAYS.includes('both') ? 'both' : WAYS.find((w) => w !== 'words');
const read = results.filter((r) => r.way === sureWay);
const hasRows = (rows) => ['있음', '비슷한 것만', '없음', null].map((h) => {
  const of = rows.filter((r) => hasOf(r.reading) === h);
  const sures = of.map((r) => r.sure?.has).filter((v) => typeof v === 'number');
  return `${h ?? '(적지 않음)'} ${of.length}${sures.length ? ` (확신 평균 ${(sures.reduce((a, b) => a + b, 0) / sures.length).toFixed(2)})` : ''}`;
}).join(', ');
const sureText = sureWay ? [
  `## 확신 (${sureWay})`, '',
  bandsTable('첫 페이지를 고른 확신 · AI가 고른 첫 페이지', bandsOf(read.filter((r) => r.expected), (r) => r.sure?.page, (r) => r.expected.some((p) => firstOf(r.reading)?.includes(p)))), '',
  bandsTable('첫 페이지를 고른 확신 · 코드가 고른 1등', bandsOf(read.filter((r) => r.expected), (r) => r.sure?.page, (r) => r.top)), '',
  bandsTable('있음이라고 읽은 확신 · 답이 있는 질문', bandsOf(read.filter((r) => hasOf(r.reading) === '있음'), (r) => r.sure?.has, (r) => !!r.expected)), '',
  `있는지 읽은 것 · 답이 있는 질문: ${hasRows(read.filter((r) => r.expected))}`,
  `있는지 읽은 것 · 없는 질문: ${hasRows(read.filter((r) => !r.expected))}`,
].join('\n') : '';
if (sureText) console.log(`\n${sureText}`);

for (const name of ['help.json', 'help.md']) if (existsSync(join(OUT, name))) renameSync(join(OUT, name), join(OUT, name.replace('help.', 'help.prev.')));
writeFileSync(join(OUT, 'help.json'), JSON.stringify({ at: new Date().toISOString(), clock: clock.said, model: llm.model ?? null, pagesOnly: PAGES_ONLY, summary, results }, null, 2));
const md = [`# 도움말 평가 ${new Date().toISOString().slice(0, 16)}`, '', table, '', ...asked.flatMap((x) => [
  `## ${x.before ? `(${x.before.join(' / ')} 다음) ` : ''}${x.q}`, `정답: ${x.none ? '없음' : x.pages.join(' | ')}`, '',
  ...results.filter((r) => r.q === x.q).flatMap((r) => [
    `**${r.way}** ${r.notFound ? '(찾지 못함)' : r.sources.join(' | ')}${r.understood ? ` · 이해: ${r.understood}` : ''}${r.onlyFor ? ` · 화면 알림: ${r.onlyFor.join(',')}만` : ''}`,
    ...(r.text ? ['', r.text, ''] : ['']),
  ]),
])].join('\n');
const extra = [learnText, sureText].filter(Boolean).join('\n\n');
writeFileSync(join(OUT, 'help.md'), extra ? md.replace('\n\n## ', `\n\n${extra}\n\n## `) : md);
console.log(`\n${join(OUT, 'help.md')}`);
process.exit(0);
