// The evaluation set: asks a real model what the AI features ask it, a few times over, and scores the answers by
// the checks in cases.mjs. It runs the server itself, with an empty database, so everything is asked as in use:
// the board chat, the summary, the guide, `@@` and the labels.
//
//   LLM_URL=http://localhost:1234/v1 npm run ai-eval            all of it, 3 times
//   npm run ai-eval -- --runs 5 라벨 대화                         only what has these words in its kind or name
//   LLM_URL=http://192.168.0.10:1234/v1 LLM_TOKEN=… npm run ai-eval    another model
//
// The scores and the answers go to e2e/.out/ai/eval.json and eval.md; the ones before stay as eval.prev.* to compare with.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app.ts';
import { openDb } from '../../server/db.ts';
import { llmFromEnv } from '../../server/llm.ts';
import { localDay } from '../../shared/dates.ts';
import { writeSummary } from '../../shared/summary.ts';
import { summaryFacts, TASKS } from '../../shared/summaryFacts.ts';
import { parseDirective } from '../../web/src/livenote/commands.ts';
import { buildPrompt, SYSTEM_PROMPT } from '../../web/src/livenote/prompts.ts';
import * as set from './cases.mjs';

const args = process.argv.slice(2);
const runsAt = args.indexOf('--runs');
const RUNS = runsAt >= 0 ? Number(args[runsAt + 1]) : 3;
const only = args.filter((a, i) => a !== '--runs' && (runsAt < 0 || i !== runsAt + 1));
const OUT = fileURLToPath(new URL('../.out/ai/', import.meta.url));
mkdirSync(OUT, { recursive: true });

// ---- The server, with the model that LLM_URL says, and labels given only when asked for ----

const llm = { ...llmFromEnv(), labelDelay: 36_000_000 };
// What the model was last asked, to show in the report with the answer.
let asked = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  if (String(url).endsWith('/chat/completions') && typeof init?.body === 'string') asked.push(JSON.parse(init.body).messages);
  return realFetch(url, init);
};
const db = openDb(':memory:');
const app = createApp(db, mkdtempSync(join(tmpdir(), 'mira-eval-')), llm);
/** Someone in a browser, who keeps their cookies. */
const client = () => {
  const cookies = new Map();
  return async (method, path, body, isStream = false) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { 'x-mira': '1', cookie: [...cookies].map((x) => x.join('=')).join('; '), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const s of res.headers.getSetCookie()) {
      const [name, value] = s.split(';')[0].split('=');
      cookies.set(name, value);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
    if (isStream) return text;
    return text ? JSON.parse(text) : null;
  };
};
const at = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
const day = (days) => localDay(new Date(Date.now() + days * 86_400_000));
const doc = (text) => ({ type: 'doc', content: text.split('\n\n').map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })) });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// ---- The sample data ----

const [first, ...others] = set.people;
const me = client();
await me('POST', '/setup', { name: first, email: 'a@example.com', password: 'password-1' });
const as = { [first]: me };
for (const [i, name] of others.entries()) {
  const { token } = await me('POST', '/invites');
  as[name] = client();
  await as[name]('POST', `/invites/${token}`, { name, email: `${i}@example.com`, password: 'password-1' });
}
const users = await me('GET', '/users');
const idOf = (name) => users.find((u) => u.name === name).id;
await me('PATCH', '/batch', { schedule: 'off' });
await me('PATCH', '/summary-batch', { hours: 0 });

/** Makes a board with its cards, each written by whoever does it, then moved, commented on and dated as it says. */
async function makeBoard({ name, guide, cards }) {
  const { id } = await me('POST', '/boards', { name });
  const { columns } = await me('GET', `/boards/${id}`);
  const made = {};
  for (const c of cards) {
    const who = c.assignee === undefined ? first : c.assignee;
    const by = as[who ?? first];
    const card = await me('POST', `/boards/${id}/cards`, {
      columnId: columns[0].id, title: c.title, assigneeId: idOf(who ?? first), ...(c.due !== undefined && { dueDate: day(c.due) }), ...(c.priority && { priority: c.priority }),
    });
    if (c.body) await by('PATCH', `/cards/${card.id}`, { description: doc(c.body) });
    for (let k = 1; k <= (c.column ?? 0); k++) await by('POST', `/cards/${card.id}/move`, { columnId: columns[k].id });
    if (who === null) await me('PATCH', `/cards/${card.id}`, { assigneeId: null });
    for (const [person, hours, text] of c.comments ?? []) {
      await as[person]('POST', `/cards/${card.id}/comments`, { body: text });
      db.prepare('UPDATE comments SET created_at = ? WHERE id = (SELECT MAX(id) FROM comments)').run(at(hours));
    }
    // Made ten days ago, begun a week ago if it is, and changed when it was last commented on, or a day and a half ago.
    const changed = Math.min(36, ...(c.comments ?? []).map(([, hours]) => hours));
    db.prepare('UPDATE cards SET created_at = ?, updated_at = ?, start_date = CASE WHEN start_date IS NULL THEN NULL ELSE ? END WHERE id = ?').run(at(240), at(changed), day(-7), card.id);
    made[c.key ?? c.title] = { ...c, id: card.id };
  }
  if (guide) await me('PATCH', `/boards/${id}/guide`, { text: doc(guide) });
  return { id, cards: made };
}
const board = await makeBoard(set.board);
const labelBoard = await makeBoard(set.labelBoard);
// Only the cards of the label board are given labels.
db.prepare('UPDATE cards SET labels_chosen = 1 WHERE board_id = ?').run(board.id);

// ---- Asking ----

/** The text of an answer that the server streams, one JSON object a line. */
const textOf = (lines) => {
  let text = '';
  for (const line of lines.trim().split('\n')) {
    const part = JSON.parse(line);
    if (part.error) throw new Error(part.error);
    if (part.text) text += part.text;
  }
  return text;
};
const ask = async (system, prompt, deep = false) => textOf(await me('POST', '/ai', { system, prompt, deep, feature: 'writing' }, true));

const kinds = {
  '보드 대화': {
    cases: set.chats,
    answer: async (c) => textOf(await me('POST', `/boards/${board.id}/chat`, {
      question: c.question, turns: (c.turns ?? []).map(([role, hours, text]) => ({ role, text, at: at(hours) })),
    }, true)),
  },
  'AI 요약': {
    cases: set.summaries,
    answer: async () => {
      const found = await summaryFacts((path) => me('GET', path.replace(/^\/api/, '')).catch(() => null), idOf(first), board.id, 'board');
      const stream = async ({ system, prompt }, text) => text(await ask(system, prompt));
      return writeSummary(TASKS.board, found.facts, found.name, stream, () => {}, AbortSignal.timeout(300_000));
    },
  },
  '지침서': {
    cases: set.guides,
    answer: async () => {
      const before = Math.max(0, ...(await me('GET', '/batch')).runs.map((r) => r.id));
      await me('POST', '/batch/run', { boardId: board.id });
      for (let i = 0; i < 1200; i++) {
        const run = (await me('GET', '/batch')).runs.find((r) => r.id > before && r.boardId === board.id && (r.status === 'done' || r.status === 'failed'));
        if (run?.status === 'failed') throw new Error(run.error);
        if (run) return run.result;
        await wait(500);
      }
      throw new Error('지침서를 10분 안에 쓰지 못했습니다.');
    },
  },
  '@@': {
    cases: set.atAts,
    answer: async (c) => {
      const directive = parseDirective(c.command);
      const prompt = buildPrompt({ directive, title: board.cards[c.card].title, guide: set.board.guide, before: c.before, after: '', reference: null });
      return ask(SYSTEM_PROMPT, prompt, directive.deep);
    },
  },
  '라벨': {
    // All the cards are given labels at once, as in use: each is a case of its own.
    cases: set.labelBoard.cards.map((c) => ({ ...c, name: c.title })),
    batch: async () => {
      // As on a board that has no labels yet: what was made in a run before would be taken again.
      db.prepare('DELETE FROM labels WHERE board_id = ?').run(labelBoard.id);
      await me('POST', '/ai/labels/redo', {});
      for (let i = 0; i < 1800; i++) {
        const state = await me('GET', '/ai/labels/redo');
        if (state.done >= state.total) break;
        if (state.error && i % 20 === 0) console.log(`      라벨: ${state.error}`);
        await wait(500);
      }
      const { cards, labels } = await me('GET', `/boards/${labelBoard.id}`);
      return (c) => cards.find((x) => x.title === c.title).labelIds.map((id) => labels.find((l) => l.id === id).name).join(', ');
    },
  },
};

// ---- Scoring ----

const any = (want) => (Array.isArray(want) ? want : [want]);
const found = (want, text) => any(want).some((w) => (w instanceof RegExp ? w.test(text) : text.includes(w)));
const shown = (want) => any(want).map((w) => (w instanceof RegExp ? w.source : w)).join(' | ');
/** Each check, and whether the answer passes it. */
function judge(c, text) {
  if (c.allowed) {
    const names = text ? text.split(', ') : [];
    return [
      [`대표 라벨 ${c.first.join('/')}`, c.first.includes(names[0])],
      ['허용 목록 밖 라벨 없음', names.every((n) => c.allowed.includes(n))],
    ];
  }
  return [...(c.has ?? []).map((w) => [`있어야 함: ${shown(w)}`, found(w, text)]), ...(c.not ?? []).map((w) => [`없어야 함: ${shown(w)}`, !found(w, text)])];
}

const models = await me('GET', '/ai/models').catch(() => null);
const model = llm.model ?? models?.auto ?? '?';
console.log(`== ${model} (${llm.url}), ${RUNS}번씩\n`);

const results = [];
for (const [kind, { cases, answer, batch }] of Object.entries(kinds)) {
  const chosen = cases.filter((c) => !only.length || only.some((w) => kind.includes(w) || c.name.includes(w)));
  if (!chosen.length) continue;
  console.log(`== ${kind}`);
  const rows = chosen.map((c) => ({ kind, name: c.name, runs: [] }));
  for (let run = 0; run < RUNS; run++) {
    const started = Date.now();
    const answerOf = batch ? await batch().catch((e) => () => { throw e; }) : null;
    for (const [i, c] of chosen.entries()) {
      const begun = Date.now();
      let text, error;
      asked = [];
      try {
        text = answerOf ? answerOf(c) : await answer(c);
      } catch (e) {
        error = e.message;
      }
      const checks = error ? [['답을 받음', false]] : judge(c, text);
      if (run === 0 && !batch) rows[i].prompt = asked.at(-1)?.map((m) => `[${m.role}]\n${m.content}`).join('\n\n');
      rows[i].runs.push({ text: text ?? `(오류) ${error}`, checks, seconds: Math.round(((batch ? Date.now() - started : Date.now() - begun) / 1000)) });
      const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
      if (!batch || i === chosen.length - 1 || failed.length) console.log(`   ${run + 1}회 ${failed.length ? 'FAIL' : 'ok  '} ${c.name}${failed.length ? ` — ${failed.join(', ')}` : ''}${batch ? '' : ` (${rows[i].runs.at(-1).seconds}초)`}`);
    }
  }
  results.push(...rows);
}

// ---- The report, and how it compares with the one before ----

const scoreOf = (rows) => {
  const runs = rows.flatMap((r) => r.runs);
  const checks = runs.flatMap((r) => r.checks);
  return { cases: runs.filter((r) => r.checks.every(([, ok]) => ok)).length / runs.length, checks: checks.filter(([, ok]) => ok).length / checks.length };
};
const percent = (x) => `${Math.round(x * 100)}%`.padStart(4);
const prevFile = join(OUT, 'eval.json');
const prev = existsSync(prevFile) ? JSON.parse(readFileSync(prevFile, 'utf8')) : null;
const prevRows = (kind) => prev?.results.filter((r) => r.kind === kind) ?? [];
const delta = (now, before) => (before === undefined || now === undefined ? '' : ` (${now >= before ? '+' : ''}${Math.round((now - before) * 100)})`);

console.log(`\n== 점수: 모든 검사를 통과한 답 / 통과한 검사${prev ? ` (괄호는 지난번 ${prev.model}, ${prev.at.slice(0, 16)}과의 차이)` : ''}`);
for (const kind of Object.keys(kinds)) {
  const rows = results.filter((r) => r.kind === kind);
  if (!rows.length) continue;
  const now = scoreOf(rows);
  // Compared on the cases that both have.
  const before = prevRows(kind).filter((b) => rows.some((r) => r.name === b.name));
  const was = before.length ? scoreOf(before) : null;
  const same = was && scoreOf(rows.filter((r) => before.some((b) => b.name === r.name)));
  console.log(`${percent(now.cases)}${delta(same?.cases, was?.cases)} / ${percent(now.checks)}${delta(same?.checks, was?.checks)}  ${kind}`);
  for (const r of rows) {
    const passed = r.runs.filter((x) => x.checks.every(([, ok]) => ok)).length;
    const old = before.find((b) => b.name === r.name);
    const oldPassed = old && old.runs.filter((x) => x.checks.every(([, ok]) => ok)).length;
    const mark = old ? (passed / r.runs.length > oldPassed / old.runs.length ? ' ↑' : passed / r.runs.length < oldPassed / old.runs.length ? ' ↓' : '') : '';
    console.log(`        ${passed}/${r.runs.length}${old ? ` (전 ${oldPassed}/${old.runs.length})` : ''}${mark}  ${r.name}`);
  }
}
const total = scoreOf(results);
console.log(`${percent(total.cases)} / ${percent(total.checks)}  전체`);

const facts = await summaryFacts((path) => me('GET', path.replace(/^\/api/, '')).catch(() => null), idOf(first), board.id, 'board');
const page = [`# AI 평가 (${model}, ${new Date().toISOString().slice(0, 16)}, ${RUNS}번씩)`, `## 보드: 요약이 받는 내용\n\n\`\`\`\n${facts?.facts}\n\`\`\``];
for (const r of results) {
  page.push(`## ${r.kind} · ${r.name}`);
  if (r.prompt) page.push(`<details><summary>1회에 모델이 받은 것</summary>\n\n\`\`\`\`\n${r.prompt}\n\`\`\`\`\n</details>`);
  for (const [i, run] of r.runs.entries()) {
    const failed = run.checks.filter(([, ok]) => !ok).map(([name]) => name);
    page.push(`### ${i + 1}회 ${failed.length ? `FAIL — ${failed.join(', ')}` : 'ok'} (${run.seconds}초)\n\n${run.text.trim()}`);
  }
}
for (const name of ['eval.json', 'eval.md']) if (existsSync(join(OUT, name))) renameSync(join(OUT, name), join(OUT, name.replace('eval.', 'eval.prev.')));
writeFileSync(prevFile, JSON.stringify({ model, url: llm.url, at: new Date().toISOString(), runs: RUNS, results }, null, 1));
writeFileSync(join(OUT, 'eval.md'), page.join('\n\n') + '\n');
console.log(`\n답: ${join(OUT, 'eval.md')}`);
process.exit(0);
