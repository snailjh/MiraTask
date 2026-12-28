import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RichNode } from '../shared/richText.ts';
import { dateAtEnd, reportItems } from '../shared/workReport.ts';
import { REPORT_SYSTEM, reportAnswer, reportRequest, splitReport, withReport } from '../shared/workReportAi.ts';

const text = (t: string): RichNode => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
const heading = (t: string): RichNode => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: t }] });

test('the answer gives the list, ticked or not, details under each, and dates at the end, whatever is around it', () => {
  const answer = [
    '<think>먼저 본문을 읽고</think>',
    '다음은 보고 목록입니다.',
    '- [x] 변경안 수령 (12/8)',
    '- [X] **1차 반영** (12. 11.)',
    '- [ ] 지원팀 변경안 수령 (지원팀, 12/22까지)',
    '  - 일시: 오전',
    '\t- 담당: 박준호',
    '* 공통 사항',
    '- [ ] ',
  ].join('\n');
  assert.deepEqual(reportAnswer(answer), [
    { text: '변경안 수령', depth: 0, done: true, date: '12/8' },
    { text: '1차 반영', depth: 0, done: true, date: '12/11' },
    { text: '지원팀 변경안 수령 (지원팀)', depth: 0, done: false, date: '12/22' },
    { text: '일시: 오전', depth: 1, done: false, date: null },
    { text: '담당: 박준호', depth: 1, done: false, date: null },
    { text: '공통 사항', depth: 0, done: null, date: null },
  ]);
  assert.deepEqual(reportAnswer('- [x] 반쯤 쓴 줄 (12'), [{ text: '반쯤 쓴 줄 (12', depth: 0, done: true, date: null }], 'while it is still being written');
});

test('a date is read from the brackets at the end, and what else is in them stays', () => {
  assert.deepEqual(dateAtEnd('반영 (지원팀, 12/22)'), { text: '반영 (지원팀)', date: '12/22' });
  assert.deepEqual(dateAtEnd('개최 (1/6(화))'), { text: '개최', date: '1/6' });
  assert.deepEqual(dateAtEnd('정리 (진행 중)'), { text: '정리 (진행 중)', date: null });
  assert.deepEqual(dateAtEnd('2/3분기 실적 정리'), { text: '2/3분기 실적 정리', date: null }, 'not in brackets');
});

test('put into the body, the list replaces the old one under 보고 and reads back the same', () => {
  const items = reportAnswer('- [x] 변경안 수령 (12/8)\n  - 기획팀, 연구팀\n- [ ] 최종 점검 회의 개최 (1/6)\n- 공통 사항');
  const doc: RichNode = {
    type: 'doc',
    content: [
      text('앞 내용'),
      heading('보고'),
      { type: 'bulletList', content: [{ type: 'listItem', content: [text('옛 줄')] }] },
      text('보고에 붙인 메모'),
      heading('참고'),
      text('뒤 내용'),
    ],
  };
  const next = withReport(doc, items);
  assert.deepEqual(next.content!.map((b) => b.type), ['paragraph', 'heading', 'taskList', 'bulletList', 'paragraph', 'heading', 'paragraph']);
  assert.deepEqual(reportItems(next), items);
  assert.equal(JSON.stringify(next).includes('옛 줄'), false);
  assert.deepEqual(splitReport(next).rest.map((b) => b.type), ['paragraph', 'heading', 'paragraph'], 'the rest of the body is as it was');

  const fresh = withReport({ type: 'doc', content: [text('본문만'), { type: 'paragraph' }] }, items);
  assert.deepEqual(fresh.content!.map((b) => b.type), ['paragraph', 'heading', 'taskList', 'bulletList'], 'a new heading at the end, without the empty line before it');
  assert.deepEqual(reportItems(withReport(null, items)), items);
});

test('the AI is told the periods, the card, its subtasks apart, and the list there is, and given the form by a made-up example', () => {
  const { system, prompt } = reportRequest(
    {
      title: '성과지표 개편', status: '진행 중', assignee: '김서연', startDate: '2026-12-01', dueDate: '2026-12-31', doneDate: null,
      body: '변경안 받음', report: '- [ ] 옛 줄', comments: [{ who: '박준호', at: '12/16', text: '지원팀은\n12/22에' }],
      subtasks: [{ title: '2차 반영', status: '할 일', dueDate: '2026-12-24', doneDate: null }],
    },
    { done: '12/14~12/18', planned: '12/21~12/25' },
  );
  assert.equal(system, REPORT_SYSTEM);
  assert.match(prompt, /실적 기간은 12\/14~12\/18, 계획 기간은 12\/21~12\/25/);
  assert.match(prompt, /예시 답:\n- \[x\]/);
  assert.match(prompt, /## 카드: 성과지표 개편\n- 상태: 진행 중 \| 담당 김서연 \| 시작 12\/1, 종료일 12\/31/);
  assert.match(prompt, /하위 작업\(표에 따로 들어감\): 2차 반영\(할 일, 종료일 12\/24\)/);
  assert.match(prompt, /## 지금의 보고 목록\n- \[ \] 옛 줄/);
  assert.match(prompt, /- \[12\/16\] 박준호: 지원팀은 12\/22에/);
  assert.ok(prompt.trimEnd().endsWith('이제 이 카드의 보고 목록만 쓰세요.'));
});
