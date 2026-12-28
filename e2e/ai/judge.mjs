// Checks the requests that capture.mjs recorded: each fits the limit, and with a real model (LLM_URL), what it answers.
// Writes e2e/.out/ai/answers.md, and keeps the one before as answers.prev.md to compare with.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { ANSWER, ASKED_AI, ASKER, CONTEXT, PROMPT_LIMIT, SELF } from '../../shared/aiText.ts';
import { check } from '../../shared/summaryText.ts';
import { readAnswer } from '../../web/src/processAi.ts';

const [, , file, dir, ...only] = process.argv;
const { users, requests } = JSON.parse(readFileSync(file, 'utf8'));
const chosen = requests.filter((r) => !only.length || only.some((o) => r.name.includes(o)));
const url = process.env.LLM_URL?.replace(/\/+$/, '');
const failures = [];
const fail = (name, why) => failures.push(`${name}: ${why}`);

console.log(`한도 ${PROMPT_LIMIT.toLocaleString()}자 (컨텍스트 ${CONTEXT}토큰 중 답에 ${ANSWER}토큰)`);
for (const r of chosen) {
  const size = r.system.length + r.prompt.length;
  console.log(`${size > PROMPT_LIMIT ? 'FAIL' : 'ok  '} ${String(size).padStart(6)}자 ${String(Math.round((size / PROMPT_LIMIT) * 100)).padStart(3)}%  ${r.name}`);
  if (size > PROMPT_LIMIT) fail(r.name, `${size}자로 한도를 넘음`);
}

/** What every answer must not have, and what the answer of each feature must have. */
const LEAKS = [[SELF, '자기 표시'], [ASKED_AI, 'AI 요청 표시'], [ASKER, '묻는 사람 표시'], ['【', '묶음 표시'], ['Mira', 'AI 이름']];
const FORMS = [
  [/요약|지연 사유/, (t) => !check(t).isWrong || '요약 형식이 아님'],
  [/지연 사유/, (t) => /다음에 할 일:/.test(t) || "'다음에 할 일:' 없음"],
  [/주간 보고/, (t) => (/이번 주:/.test(t) && /다음 주:/.test(t)) || "'이번 주:', '다음 주:' 없음"],
  // Asked to change a table, it writes all of it again, and none of its steps are gone.
  [/프로세스 AI/, (t, r) => {
    const had = (r.prompt.split('지금 표:\n')[1] ?? '').split('\n\n')[0].split('\n').filter((l) => /^\d+ \|/.test(l)).length;
    const steps = readAnswer(t, users, [], () => true).steps.length;
    return (steps > 0 && steps >= had) || `단계 ${had}개 가운데 ${steps}개만 씀${had ? ' (앱은 이런 답을 버리고 다시 물음)' : ''}`;
  }],
  [/지침서.*쓰기/, (t) => /^#+ *(이 보드가 하는 일|자주 나오는 작업|정해진 규칙과 결정|새 카드에 적을 것)/.test(t.trim()) || '지침서 제목으로 시작하지 않음'],
  [/묻기|Mira 댓글/, (t) => !/^#{1,6} /m.test(t) || '제목을 씀'],
  [/Mira 댓글/, (t) => !/^@/.test(t.trim()) || '부른 사람 이름으로 시작함'],
];

if (url) {
  const list = await fetch(`${url.replace(/\/v1$/, '')}/api/v0/models`).then((r) => r.json()).catch(() => null);
  const model = process.env.LLM_MODEL || list?.data?.find((m) => m.id === 'google/gemma-4-e4b')?.id || list?.data?.find((m) => m.state === 'loaded' && m.type !== 'embeddings')?.id;
  const loaded = list?.data?.find((m) => m.id === model)?.loaded_context_length;
  console.log(`\n${model}, 올라간 컨텍스트 ${loaded ?? '알 수 없음'}토큰`);
  if (loaded && loaded < CONTEXT) fail(model, `컨텍스트가 ${loaded}토큰으로 ${CONTEXT}보다 작음`);
  const page = [`# AI 답 (${model}, ${new Date().toISOString().slice(0, 16)})`];
  for (const r of chosen) {
    const started = Date.now();
    // As the server asks: without a limit on the answer, which is to fit in what the prompt leaves.
    const body = (effort) => JSON.stringify({ model, temperature: 0.4, stream: false, ...(effort && { reasoning_effort: effort }), messages: [{ role: 'system', content: r.system }, { role: 'user', content: r.prompt }] });
    const send = (effort) => fetch(`${url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(effort) });
    let res = await send('none');
    if (res.status === 400) res = await send();
    const json = await res.json().catch(() => ({}));
    const choice = json.choices?.[0];
    const text = choice?.message?.content ?? '';
    const tokens = json.usage?.prompt_tokens;
    const problems = [
      !res.ok && `요청 실패 ${res.status} ${JSON.stringify(json).slice(0, 200)}`,
      tokens > CONTEXT - ANSWER && `프롬프트가 ${tokens}토큰으로 ${CONTEXT - ANSWER}토큰을 넘음`,
      json.usage?.total_tokens > CONTEXT && `답까지 ${json.usage.total_tokens}토큰으로 컨텍스트 ${CONTEXT}토큰을 넘음`,
      choice?.finish_reason === 'length' && '답이 잘림',
      ...LEAKS.filter(([word]) => text.includes(word)).map(([, what]) => `답에 ${what}`),
      ...FORMS.filter(([name]) => name.test(r.name)).map(([, test]) => test(text, r)).filter((x) => x !== true),
    ].filter(Boolean);
    problems.forEach((p) => fail(r.name, p));
    const size = r.system.length + r.prompt.length;
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${r.name}: ${tokens ?? '?'}토큰 (${(size / tokens).toFixed(2)}자/토큰), ${Math.round((Date.now() - started) / 1000)}초${problems.length ? ` — ${problems.join(', ')}` : ''}`);
    page.push(`## ${r.name}\n${size}자, ${tokens ?? '?'}토큰${problems.length ? `\n\n문제: ${problems.join(', ')}` : ''}\n\n${text.trim()}`);
  }
  const out = `${dir}/answers.md`;
  if (existsSync(out)) renameSync(out, `${dir}/answers.prev.md`);
  writeFileSync(out, page.join('\n\n') + '\n');
  console.log(`\n답: ${out}${existsSync(`${dir}/answers.prev.md`) ? ` (지난번: ${dir}/answers.prev.md)` : ''}`);
} else {
  console.log('\nLLM_URL이 없어 실제 모델의 답은 보지 않았습니다.');
}

if (failures.length) {
  console.log(`\n== 문제 ${failures.length}개\n${failures.map((f) => `- ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('\n== 문제 없음');
