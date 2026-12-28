import assert from 'node:assert/strict';
import { test } from 'node:test';
import { today } from '../shared/format.ts';
import type { RichNode } from '../shared/richText.ts';
import type { Card, Column } from '../shared/types.ts';
import { addDays, mondayOf } from '../shared/weekly.ts';
import { GOES_ON, moved, periodHead, periodOf, reportItems, slashed, type Source, workReport, workReportHtml, workReportText } from '../shared/workReport.ts';

const columns: Column[] = [
  { id: 10, name: '할 일', isDone: false, color: 'gray' },
  { id: 11, name: '진행 중', isDone: false, color: 'blue' },
  { id: 12, name: '완료', isDone: true, color: 'green' },
];
const week = mondayOf(today());
const day = (n: number) => addDays(week, n); // 0 is this Monday, 7 the next
const periods = [periodOf(week, 1), periodOf(day(7), 1)] as [ReturnType<typeof periodOf>, ReturnType<typeof periodOf>];

let next = 1;
const card = (title: string, more: Partial<Card> = {}): Card => {
  const id = next++;
  return {
    id, number: id, parentId: null, columnId: 11, title, priority: 'medium', dueDate: null, startDate: null, doneDate: null, dueFrom: null,
    createdBy: 1, assigneeId: 1, labelIds: [], aiLabelIds: [], checkDone: 0, checkTotal: 0, commentCount: 0, fileCount: 0,
    updatedAt: '2026-12-01T00:00:00.000Z', process: null, after: [], ...more,
  };
};
const source = (cards: Card[], more: Partial<Source> = {}): Source => ({ board: { id: 1, name: '데이터·성과관리실' }, isRun: false, cards, columns, onlyOf: null, ...more });
const none = { order: [], dates: {} };
const texts = (lines: { mark: string; text: string; date: string }[]) => lines.map((l) => `${l.mark} ${l.text}${l.date ? ` [${l.date}]` : ''}`);

test('a 과제 shows its 작업 in each period they belong to, with 완료일정', () => {
  const task = card('성과 지표 정비', { startDate: day(-7), dueDate: day(11) });
  const done = card('지표 초안', { parentId: task.id, columnId: 12, doneDate: day(2), dueDate: day(3) });
  const due = card('검토 회의', { parentId: task.id, startDate: day(8), dueDate: day(9) });
  const later = card('최종 보고', { parentId: task.id, dueDate: day(20) });
  const [t] = workReport([source([task, done, due, later])], periods, none, () => []);
  assert.deepEqual(texts(t.sides[0]), [`◇ 성과 지표 정비 [${GOES_ON}]`, `- 지표 초안 [${slashed(day(2))}]`], 'what was done this week, and the 과제 going on');
  assert.deepEqual(texts(t.sides[1]), [`◇ 성과 지표 정비 [${slashed(day(11))}]`, `- 검토 회의 [${slashed(day(9))}]`], 'what is to be done next week, ending in it');
  assert.equal(t.key, `c${task.id}`);
});

test('late work goes on, work without dates is left out unless under way, and done work stays in its week', () => {
  const late = card('밀린 일', { dueDate: day(-3) });
  const idle = card('언젠가 할 일', { columnId: 10 });
  const doing = card('하고 있는 일');
  const old = card('지난주에 끝낸 일', { columnId: 12, doneDate: day(-4) });
  const tasks = workReport([source([late, idle, doing, old])], periods, none, () => []);
  assert.deepEqual(tasks.map((t) => t.sides.map((s) => s[0]?.text ?? '')), [['밀린 일', '밀린 일'], ['하고 있는 일', '하고 있는 일']]);
  assert.equal(tasks[0].sides[0][0].date, GOES_ON);
});

test('ㆍ come from the list under 보고, and a board of others gives only what our people do', () => {
  const ours = card('우리 일', { dueDate: day(4), assigneeId: 1 });
  const theirs = card('남의 일', { dueDate: day(4), assigneeId: 9 });
  const mixed = card('같이 하는 일', { dueDate: day(4), assigneeId: 9 });
  const mine = card('내 몫', { parentId: mixed.id, dueDate: day(3), assigneeId: 1 });
  const other = card('남의 몫', { parentId: mixed.id, dueDate: day(3), assigneeId: 9 });
  const tasks = workReport(
    [source([], {}), source([ours, theirs, mixed, mine, other], { board: { id: 2, name: '다른 보드' }, onlyOf: [1] })],
    periods,
    none,
    (id) => (id === mine.id ? [{ text: '자료 수집 완료', depth: 0, done: null, date: null }] : []),
  );
  assert.deepEqual(tasks.map((t) => texts(t.sides[0])), [[`◇ 우리 일 [${slashed(day(4))}]`], [`◇ 같이 하는 일 [${slashed(day(4))}]`, `- 내 몫 [${slashed(day(3))}]`, 'ㆍ 자료 수집 완료']]);
  assert.deepEqual(tasks[1].who, [9, 1], 'who does the 과제 first');
});

test('a process board is one 과제, its steps the 작업', () => {
  const a = card('기획', { columnId: 12, doneDate: day(1), dueDate: day(1), assigneeId: 2 });
  const b = card('실행', { startDate: day(2), dueDate: day(10), assigneeId: 3 });
  const [t] = workReport([source([a, b], { board: { id: 5, name: '연간 평가 2026' }, isRun: true })], periods, none, () => []);
  assert.equal(t.key, 'b5');
  assert.deepEqual(texts(t.sides[0]), [`◇ 연간 평가 2026 [${GOES_ON}]`, `- 기획 [${slashed(day(1))}]`, `- 실행 [${GOES_ON}]`]);
  assert.deepEqual(texts(t.sides[1]), [`◇ 연간 평가 2026 [${slashed(day(10))}]`, `- 실행 [${slashed(day(10))}]`]);
});

test('the order and 완료일정 written by hand are kept', () => {
  const first = card('첫째', { dueDate: day(2) });
  const second = card('둘째', { dueDate: day(2) });
  const settings = { order: [`c${second.id}`], dates: { [`c${first.id}@${week}`]: '12월 말' } };
  const tasks = workReport([source([first, second])], periods, settings, () => []);
  assert.deepEqual(tasks.map((t) => t.sides[0][0].text), ['둘째', '첫째']);
  assert.equal(tasks[1].sides[0][0].date, '12월 말');
  assert.equal(tasks[1].sides[0][0].auto, slashed(day(2)));
  assert.deepEqual(moved(tasks, `c${first.id}`, -1), [`c${first.id}`, `c${second.id}`]);
  assert.deepEqual(moved(tasks, `c${first.id}`, 1), [`c${second.id}`, `c${first.id}`], 'the last stays last');
});

test('a period spans whole weeks and is headed by its working days', () => {
  const p = periodOf('2026-12-14', 2);
  assert.deepEqual(p, { from: '2026-12-14', to: '2026-12-27' });
  assert.equal(periodHead(p), '(12. 14. ~ 12. 25.)');
  assert.equal(periodHead(periodOf('2026-12-14', 1)), '(12. 14. ~ 12. 18.)');
});

test('the list under 보고 gives 작업 and what is under them, ends at the next heading, and reads a date at the end', () => {
  const text = (t: string): RichNode => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
  const item = (t: string, sub?: RichNode): RichNode => ({ type: 'listItem', content: [text(t), ...(sub ? [sub] : [])] });
  const doc: RichNode = {
    type: 'doc',
    content: [
      text('본문'),
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '보고' }] },
      { type: 'bulletList', content: [item('하나 (12/23)', { type: 'bulletList', content: [item('그 밑', { type: 'bulletList', content: [item('더 밑')] })] }), item('둘 (12. 9.)')] },
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [text('셋'), { type: 'bulletList', content: [item('셋의 밑')] }] }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '메모' }] },
      { type: 'bulletList', content: [item('넷')] },
    ],
  };
  assert.deepEqual(reportItems(doc), [
    { text: '하나', depth: 0, done: null, date: '12/23' },
    { text: '그 밑', depth: 1, done: null, date: null },
    { text: '더 밑', depth: 1, done: null, date: null },
    { text: '둘', depth: 0, done: null, date: '12/9' },
    { text: '셋', depth: 0, done: true, date: null },
    { text: '셋의 밑', depth: 1, done: true, date: null },
  ]);
  assert.deepEqual(reportItems({ type: 'doc', content: [text('보고')] }), [], 'not a heading');
  assert.deepEqual(reportItems(null), []);
});

test('in a card, the body gives - and ㆍ: what is ticked is 실적, what is not is 계획, the rest both; subtasks come after', () => {
  const task = card('업무 정의', { startDate: day(-7), dueDate: day(20) });
  const sub = card('업무분장표 작성', { parentId: task.id, startDate: day(0), dueDate: day(9) });
  const items = (id: number) =>
    id === task.id
      ? [
          { text: '현황 조사', depth: 0 as const, done: true, date: '12/15' },
          { text: '설문 3건', depth: 1 as const, done: true, date: null },
          { text: '팀 검토', depth: 0 as const, done: false, date: null },
          { text: '자료 정리', depth: 0 as const, done: null, date: null },
        ]
      : id === sub.id ? [{ text: '초안', depth: 0 as const, done: null, date: null }] : [];
  const [t] = workReport([source([task, sub])], periods, { order: [], dates: { [`c${task.id}i2@${day(7)}`]: '12/24' } }, items);
  assert.deepEqual(texts(t.sides[0]), [`◇ 업무 정의 [${GOES_ON}]`, '- 현황 조사 [12/15]', 'ㆍ 설문 3건', '- 자료 정리', `- 업무분장표 작성 [${GOES_ON}]`, 'ㆍ 초안']);
  assert.deepEqual(texts(t.sides[1]), [`◇ 업무 정의 [${GOES_ON}]`, '- 팀 검토 [12/24]', '- 자료 정리', `- 업무분장표 작성 [${slashed(day(9))}]`, 'ㆍ 초안'], 'a date written by hand');
});

test('a card not done with 계획 left in its list goes on into the second period, though it ends in the first', () => {
  // Keep this task within the first period and never overdue, even on Friday or the weekend.
  const task = card('회의 준비', { startDate: day(0), dueDate: periods[0].to });
  const plan = (done: boolean | null) => () => [{ text: '의견 수렴', depth: 0 as const, done, date: null }];
  assert.deepEqual(texts(workReport([source([task])], periods, none, plan(false))[0].sides[1]), [`◇ 회의 준비 [${GOES_ON}]`, '- 의견 수렴']);
  assert.deepEqual(workReport([source([task])], periods, none, plan(null))[0].sides[1], [], 'not for what is in both');
  const done = card('끝낸 회의', { columnId: 12, doneDate: day(2), dueDate: day(3) });
  assert.deepEqual(workReport([source([done])], periods, none, plan(false))[0].sides[1], [], 'nor once it is done');
});

test('the table for 한글 has the team down the side, a row for each line, and no unsafe text', () => {
  const task = card('A<B> & "C"', { dueDate: day(2), assigneeId: 1 });
  const sub = card('작업', { parentId: task.id, dueDate: day(9), assigneeId: 2 });
  const tasks = workReport([source([task, sub])], periods, none, () => []);
  const nameOf = (id: number) => ({ 1: '김', 2: '이' })[id] ?? '';
  const html = workReportHtml('데이터·성과관리실', periods, tasks, nameOf);
  assert.match(html, /<td rowspan="2"[^>]*>데<br>이<br>터<br>·<br>성/);
  assert.match(html, /A&lt;B&gt; &amp; &quot;C&quot;/);
  assert.doesNotMatch(html, /A<B>/);
  assert.equal(html.match(/<tr>/g)?.length, 3, 'the head and two lines');
  assert.ok(html.includes(periodHead(periods[0])) && html.includes('완료일정') && html.includes('담당'));
  assert.match(html, />김<br>이</);
  const plain = workReportText(periods, tasks, nameOf).split('\n');
  assert.equal(plain.length, 3);
  assert.equal(plain[1].split('\t').length, 6);
});
