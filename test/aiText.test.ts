import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardList, commentLine, dueText, glanceOf, linesThatFit, momentText, NOW_RULE, people, PROMPT_LIMIT, share, stageText, talkLine, todayLine, withoutToday } from '../shared/aiText.ts';
import { localDay } from '../shared/dates.ts';
import { formatDay } from '../shared/format.ts';
import type { Card, Column, User } from '../shared/types.ts';
import { weeklyFacts, weeklyRequest, weeksFrom } from '../shared/weekly.ts';
import { isCut, readAnswer, toPrompt } from '../web/src/processAi.ts';
import { parseDirective } from '../web/src/livenote/commands.ts';

const user = (id: number, name: string, isAgent = false): User => ({ id, name, email: `${id}@example.com`, role: 'member', active: true, image: null, isAgent, hasOtp: false, invitedBy: null, isGuest: false });
const users = [user(1, '한지우'), user(2, '박준호'), user(3, 'Mira', true)];
const inDays = (days: number) => localDay(new Date(Date.now() + days * 86_400_000));

test('the AI reads what it said itself apart from what people said, and who asks now', () => {
  const p = people(users, 1);
  assert.equal(commentLine(p, { userId: 3, text: '@한지우 예정대로입니다.' }), '나(AI): @한지우 예정대로입니다.');
  assert.equal(commentLine(p, { userId: 1, text: '@Mira 검토해봐' }), '한지우(지금 물은 사람, AI에게 물음): @Mira 검토해봐');
  const evening = new Date();
  evening.setHours(18, 5, 0, 0);
  assert.equal(commentLine(p, { userId: 2, text: '시안\n올렸어요', at: evening.toISOString() }), `박준호, ${formatDay(localDay(evening))} 18:05: 시안 올렸어요`, 'to the minute');
  assert.equal(p.writer(3, '', true), '나(AI, 바로 앞의 내 답)');
  assert.deepEqual([p.assignee(1), p.assignee(2), p.assignee(null)], ['담당 한지우(지금 물은 사람)', '담당 박준호', '담당자 없음']);
  assert.equal(people(users).writer(1), '한지우', 'nobody is marked when nobody asks');
});

test('due dates are counted, and stages are told in the same words everywhere', () => {
  // With the year where the day is in another one, as three days from the end of December are.
  assert.match(dueText(inDays(3), false)!, /^마감 (?:\d+년 )?\d+월 \d+일 \(.\), 3일 남음$/);
  assert.match(dueText(inDays(0), false)!, /, 오늘$/);
  assert.match(dueText(inDays(-2), false)!, /, 2일 지남$/);
  assert.match(dueText(inDays(-2), true)!, /^마감 (?:\d+년 )?\d+월 \d+일 \(.\)$/, 'what is done is not late any more');
  assert.equal(dueText(null, false), null);
  const columns = [{ id: 1, name: '할 일', isDone: false }, { id: 2, name: '검토', isDone: false }, { id: 3, name: '완료', isDone: true }] as Column[];
  assert.deepEqual([1, 2, 3].map((id) => stageText(columns, id)), ['시작 전', '진행 중(검토 컬럼)', '완료']);
});

test('the AI is never given work, nor offered as someone to give it to', () => {
  const prompt = toPrompt('온보딩', [], users, users[0], [], '단계를 만들어 줘');
  assert.match(prompt, /^팀원: 한지우, 박준호$/m);
  const { steps } = readAnswer('답: 만들었습니다.\n1 | 접수 | 핵심 | Mira | 1 | - |\n2 | 발급 | 핵심 | 박준호 | 1 | 1 |', users, [], () => true);
  assert.deepEqual(steps.map((s) => s.assigneeId), [null, 2]);
});

test('the parts of a prompt share the limit, and what is cut is said to be', () => {
  const part = (text: string) => (size: number) => text.slice(0, size);
  // What needs less than its share leaves the rest to the others, by their weights.
  assert.deepEqual(share(1006, [[1, part('a'.repeat(100))], [1, part('b'.repeat(2000))], [2, part('c'.repeat(2000))]]).map((t) => t.length), [100, 300, 600]);
  assert.deepEqual(share(1006, [[1, part('a'.repeat(10))], [1, part('b'.repeat(20))]]).map((t) => t.length), [10, 20], 'all of it, when all fits');
  const lines = Array.from({ length: 10 }, (_, i) => `- 줄 ${i}`);
  assert.deepEqual(linesThatFit(lines, 100), lines);
  const kept = linesThatFit(lines, 40);
  assert.ok(kept.join('\n').length <= 40);
  assert.equal(kept.at(-1), `- 그 밖에 ${10 - kept.length + 1}개 더 있음`);
});

test('a weekly report of many cards keeps to the limit, with its counts whole', () => {
  const columns = [{ id: 1, name: '할 일', isDone: false }, { id: 2, name: '진행 중', isDone: false }, { id: 3, name: '완료', isDone: true }] as Column[];
  const card = (n: number) => ({ id: n, number: n, title: `${n}번 작업`, columnId: 1, assigneeId: 1, priority: 'medium', dueDate: inDays(1), startDate: null, doneDate: null, parentId: null, checkDone: 0, checkTotal: 0 }) as unknown as Card;
  const [week, next] = weeksFrom('2026-12-07');
  const many = Math.ceil(PROMPT_LIMIT / 150);
  const tables = [{ week, rows: Array.from({ length: many }, (_, i) => ({ card: card(i + 1), isLate: false, subtasks: null })) }, { week: next, rows: [] }];
  const facts = weeklyFacts(tables, columns, users, () => '긴 메모 '.repeat(200), '웹사이트');
  const { system, prompt } = weeklyRequest(facts, '웹사이트');
  assert.ok(system.length + prompt.length <= PROMPT_LIMIT);
  assert.match(prompt, new RegExp(`## 이번 주 할 일 \\(.+?\\): ${many}개\\n`));
  assert.match(prompt, /- 그 밖에 \d+개 더 있음\n\n## 다음 주 할 일 \(.+?\): 0개\n- 할 일 없음/);
  assert.match(prompt, /메모: 긴 메모[^\n]{200,300}…\n/, 'a long memo is cut');
});

test('a process table that the AI stopped writing halfway is not taken', () => {
  const steps = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, title: `${i + 1}단계`, note: '', assigneeId: null, days: 1, after: [] }));
  assert.ok(isCut(steps, steps.slice(0, 4), '3단계와 4단계를 동시에 하게 바꿔 줘'));
  assert.ok(!isCut(steps, steps.slice(0, 9), '7단계는 빼 줘'));
  assert.ok(!isCut(steps, steps.slice(0, 5), '5단계로 줄여 줘'));
  assert.ok(!isCut(steps, steps, '담당자를 정해 줘'));
  const prompt = toPrompt('큰 프로세스', steps.map((s) => ({ ...s, note: '아주 긴 설명 '.repeat(50) })), users, users[0], [], '바꿔 줘');
  assert.ok(prompt.split('\n').every((l) => l.length < 200), 'notes are cut in the table');
});

test('cards still to do are listed apart from those done, and are the last to be cut', () => {
  const toDo = ['- #12 본문에서 티켓 호출 | 시작 전', '- #14 컬럼 수정 제외 | 진행 중'];
  const done = ['- #11 프로젝트 아이콘 정리 | 완료 | 마감 12월 18일 (금)'];
  assert.equal(
    cardList('카드 목록', toDo, done, 1000),
    '# 카드 목록 (3개)\n## 아직 끝나지 않은 카드 (2개)\n- #12 본문에서 티켓 호출 | 시작 전\n- #14 컬럼 수정 제외 | 진행 중\n## 끝난 카드 (1개)\n- #11 프로젝트 아이콘 정리 | 완료 | 마감 12월 18일 (금)',
  );
  const small = cardList('카드 목록', toDo, done, 160);
  assert.match(small, /## 아직 끝나지 않은 카드 \(2개\)\n- #12[^\n]*\n- #14/, 'all still to do');
  assert.match(small, /## 끝난 카드 \(1개 중 0개\)\n없음/, 'says what it left out');
  assert.equal(cardList('카드 목록', [], [], 1000), '# 카드 목록 (0개)\n## 아직 끝나지 않은 카드 (0개)\n없음\n## 끝난 카드 (0개)\n없음');
});

test('what was said, written and changed is told with its time, which the AI is to follow', () => {
  const morning = new Date();
  morning.setHours(9, 7, 0, 0);
  const day = formatDay(localDay(morning));
  assert.equal(momentText(morning.toISOString()), `${day} 09:07`);
  assert.equal(momentText(localDay(morning)), day, 'a day alone');
  assert.equal(talkLine({ role: 'me', text: '문제점\n없어?', at: morning.toISOString() }), `[${day} 09:07] 사용자: 문제점 없어?`);
  assert.equal(talkLine({ role: 'ai', text: '없습니다.' }), '도우미: 없습니다.', 'kept before times were');
  assert.match(todayLine(), /^오늘은 .+이고, 지금은 \d\d:\d\d입니다\.$/);
  assert.match(NOW_RULE, /나중에 달린 댓글이나 바뀐 카드/);
});

test('a checklist asked for in words is made as one, unless text is asked for by name', () => {
  assert.equal(parseDirective('체크리스트로 정리해 줘').kind, 'check');
  assert.equal(parseDirective('.바꾸기 할 일 목록으로 바꿔 줘').kind, 'check');
  assert.equal(parseDirective('.글 체크리스트를 쓰는 요령을 알려 줘').kind, 'text');
  assert.equal(parseDirective('세 줄로 요약해 줘').kind, 'text');
});

test('the board chat is told beforehand which cards are late and which nobody does', () => {
  const day = (days: number) => localDay(new Date(Date.now() + days * 86_400_000));
  const glance = glanceOf([
    { number: 1, title: '늦은 일', dueDate: day(-2), assigneeId: 1 },
    { number: 2, title: '오늘 일', dueDate: day(0), assigneeId: null },
    { number: 3, title: '먼 일', dueDate: day(9), assigneeId: 1 },
  ]);
  assert.match(glance, /마감이 지난 카드: 1개 — #1 늦은 일 \(2일 지남\)/);
  assert.match(glance, /오늘 마감인 카드: 1개 — #2 오늘 일\n/);
  assert.match(glance, /담당자가 없는 카드: 1개 — #2 오늘 일$/);
});

test('what a draft asks is the same a minute or a day later, so that one written already is kept', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 15, 14, 7) });
  const ask = (line: string) => `${line} 실적 기간은 12/14~12/18, 계획 기간은 12/21~12/25입니다.\n카드: 결제 오류`;
  const before = ask(todayLine());
  t.mock.timers.setTime(new Date(2026, 11, 17, 9, 30).getTime());
  const after = ask(todayLine());
  assert.notEqual(before, after);
  assert.equal(withoutToday(before), withoutToday(after));
  assert.equal(withoutToday(before), '실적 기간은 12/14~12/18, 계획 기간은 12/21~12/25입니다.\n카드: 결제 오류');
});
