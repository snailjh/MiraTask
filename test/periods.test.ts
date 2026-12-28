import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daysFrom, periodOf } from '../shared/dates.ts';

// A Monday.
const TODAY = '2026-12-28';
const of = (question: string, today = TODAY) => {
  const p = periodOf(question, today);
  return p && [p.said, p.from, p.to];
};

test('the period a question names, in days counted from today, weeks from Monday', () => {
  assert.deepEqual(of('지난주 내가 처리한 일은?'), ['지난주', '2026-12-21', '2026-12-27']);
  assert.deepEqual(of('저번 주에 끝난 거'), ['지난주', '2026-12-21', '2026-12-27']);
  assert.deepEqual(of('지지난주에 한 일'), ['지지난주', '2026-12-14', '2026-12-20']);
  assert.deepEqual(of('이번 주에 끝난 카드는?'), ['이번 주', '2026-12-28', '2027-01-03']);
  assert.deepEqual(of('다음 주 마감은?'), ['다음 주', '2027-01-04', '2027-01-10']);
  assert.deepEqual(of('어제 완료된 카드 있어?'), ['어제', '2026-12-27', '2026-12-27']);
  assert.deepEqual(of('그저께 바뀐 카드'), ['그저께', '2026-12-26', '2026-12-26']);
  assert.deepEqual(of('오늘 마감인 일'), ['오늘', '2026-12-28', '2026-12-28']);
  assert.deepEqual(of('최근 7일 동안 완료된 카드는?'), ['최근 7일', '2026-12-22', '2026-12-28']);
  assert.deepEqual(of('지난 2주간 한 일'), ['최근 2주', '2026-12-15', '2026-12-28']);
  assert.deepEqual(of('사흘 동안 바뀐 카드'), ['최근 3일', '2026-12-26', '2026-12-28']);
  assert.deepEqual(of('최근 일주일'), ['최근 7일', '2026-12-22', '2026-12-28']);
  assert.deepEqual(of('이번 달에 내가 완료한 카드 몇 개야?'), ['이번 달', '2026-12-01', '2026-12-31']);
  assert.deepEqual(of('지난달 실적'), ['지난달', '2026-11-01', '2026-11-30']);
  assert.deepEqual(of('지난달', '2027-01-05'), ['지난달', '2026-12-01', '2026-12-31']);
  assert.deepEqual(of('12월 24일에 끝난 일'), ['12월 24일', '2026-12-24', '2026-12-24']);
  assert.deepEqual(of('12월 21일부터 24일까지'), ['12월 21일부터 12월 24일까지', '2026-12-21', '2026-12-24']);
  assert.deepEqual(of('11월에 한 일'), ['11월', '2026-11-01', '2026-11-30']);
  // A month or a day without the year that is far ahead is last year's.
  assert.deepEqual(of('12월에 끝난 일', '2027-01-05'), ['12월', '2026-12-01', '2026-12-31']);
  assert.deepEqual(of('지난 금요일에 끝낸 일'), ['지난주 금요일', '2026-12-25', '2026-12-25']);
  assert.deepEqual(of('지난 주말에 바뀐 카드'), ['지난 주말', '2026-12-26', '2026-12-27']);
  assert.deepEqual(of('올해 완료한 카드 수'), ['올해', '2026-01-01', '2026-12-31']);
  // On a Sunday the week is the one that ends that day.
  assert.deepEqual(of('이번 주', '2026-12-27'), ['이번 주', '2026-12-21', '2026-12-27']);
});

test('words that only look like a period name none', () => {
  for (const q of ['지금 주요 일은?', '작업 전 주요 확인 사항', '한동안 안 바뀐 카드', '최근에 끝난 카드', '회의록 있어?', '박준호님이 맡은 일', '3개월 계획 카드'])
    assert.equal(periodOf(q, TODAY), null, q);
});

test('how far a day is from today', () => {
  assert.deepEqual(['2026-12-28', '2026-12-27', '2026-12-29', '2026-12-24', '2027-01-02'].map((d) => daysFrom(d, TODAY)), ['오늘', '어제', '내일', '4일 전', '5일 뒤']);
});

test('the board AI is given the cards of the period that the question names, of whom it names', async () => {
  const { periodPart } = await import('../server/chat.ts');
  const users = [{ id: 1, name: '김서연' }, { id: 2, name: '박준호' }] as never[];
  const me = users[0];
  const card = (number: number, assigneeId: number, done: string | null, due: string | null = null) =>
    ({ id: number, number, title: `카드${number}`, assigneeId, doneDate: done, dueDate: due, startDate: null, updatedAt: `${done ?? '2026-12-01'}T09:00:00.000Z`, columnId: done ? 3 : 1 }) as never;
  const cards = [card(1, 1, '2026-12-22'), card(2, 1, '2026-12-26'), card(3, 2, '2026-12-24'), card(4, 1, '2026-12-28'), card(5, 1, null, '2026-12-30'), card(6, 2, null, '2027-01-06')];
  const stage = (c: { columnId: number }) => (c.columnId === 3 ? 'done' : 'todo') as 'done' | 'todo';
  const lastWeek = periodOf('지난주', TODAY);
  const listed = (text: string | null) => [...(text ?? '').matchAll(/^- #(\d+)/gm)].map((m) => Number(m[1]));
  assert.deepEqual(listed(periodPart('지난주 내가 처리한 일은?', cards, stage, users, me, lastWeek)), [2, 1]);
  assert.deepEqual(listed(periodPart('박준호님이 지난주에 끝낸 일은?', cards, stage, users, me, lastWeek)), [3]);
  assert.deepEqual(listed(periodPart('지난주에 끝난 카드', cards, stage, users, me, lastWeek)), [2, 3, 1]);
  assert.match(periodPart('지난주 내가 처리한 일은?', cards, stage, users, me, lastWeek)!, /'지난주'는 12월 21일 \(월\)부터 12월 27일 \(일\)까지입니다[\s\S]*묻는 사람\(김서연\)이 담당인 카드: 2개/);
  // A due date is asked of what is still to do.
  assert.deepEqual(listed(periodPart('이번 주 마감은?', cards, stage, users, me, periodOf('이번 주', TODAY))), [5]);
  assert.match(periodPart('어제 끝낸 거', cards, stage, users, me, periodOf('어제', TODAY))!, /완료한 카드 중 .*: 없음|완료한 카드: 없음/);
  assert.equal(periodPart('남은 일은?', cards, stage, users, me, null), null);
});
