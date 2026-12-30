import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filteredCards, MOVED_BY, priorCards } from '../server/chat.ts';
import { rootCauses } from '../shared/delay.ts';
import { plan } from '../shared/process.ts';
import type { Card, User } from '../shared/types.ts';
import { matchSteps, changedFields, parallelEdit } from '../web/src/processAi.ts';

for (const n of [6, 15, 30, 60]) {
  test('parallel scheduling preserves existing fields and dependencies at ' + n + ' steps', () => {
    const before = Array.from({ length: n }, (_, i) => ({
      id: 100 + i, title: '작업 ' + i, days: i % 4 + 1, note: '기록 ' + i,
      assigneeId: i % 2 ? 5 : null, after: i ? [99 + i] : [],
    }));
    const original = structuredClone(before);
    const next = parallelEdit(before, '3단계와 4단계를 동시에 하도록 바꿔 줘')!;
    assert.deepEqual(before, original);
    assert.deepEqual(next, original.map((s, i) => i === 3 ? { ...s, after: [101] } : i === 4 ? { ...s, after: [102, 103] } : s));
    const slots = plan(next).slots;
    assert.equal(slots.get(102)?.start, slots.get(103)?.start);
    assert.equal(changedFields(before, next), '선행 관계 2건');
    assert.equal(changedFields(before, original), '');
    assert.match(changedFields(before, next.map((s) => ({ ...s, days: s.days + 1 }))), /기간/);
    assert.equal(parallelEdit(before, '3단계와 4단계를 동시에 하고 기간도 바꿔 줘'), null);
    assert.throws(() => parallelEdit(before, '3단계와 99단계를 동시에 해줘'));
  });
}

test('intersections use the current card set, including the previous answer scope', () => {
  const cards = [null, 1, null, 1].map((assigneeId, i) => ({
    number: i + 1, title: '카드', assigneeId, dueDate: i < 2 ? '2000-01-01' : '2099-01-01',
  })) as Card[];
  const users = [{ id: 1, name: '김서연' }] as User[];
  assert.equal(filteredCards('담당자가 없고 마감도 지난 카드 번호만 알려줘.', cards, [], users), '#1');
  assert.equal(filteredCards('김서연이 맡은 일 중 마감이 지나지 않은 것만 카드 번호로 알려줘.', cards, [], users), '#4');
  assert.equal(filteredCards('그중 담당자가 없는 건 뭐야?', cards, cards.slice(0, 2), users), '- #1 카드');
  assert.equal(filteredCards('그중 담당자가 없는 건 뭐야?', cards, [], users), null);
  assert.equal(filteredCards('김서연이 맡은 일 중 마감이 지나지 않은 것만 알려줘.', cards, [], users.concat(users)), null);
});

test('delay reports keep root causes in order and retry missing causes', () => {
  const facts = '【지연이 시작된 단계: 1개】\n- #1 접수 | 미착수\n【앞 단계 때문에 밀린 단계: 1개】\n- #2 검토 | 지연';
  const text = '접수 지연\n#1 접수: 미착수\n#2 검토: 대기\n다음에 할 일: 접수';
  assert.equal(rootCauses(text, facts), '접수 지연\n- #1 접수: 미착수\n다음에 할 일: 접수');
  assert.equal(rootCauses(text.replace('#1', '#4'), facts), '');
});

test('follow-up references never expand beyond visible and unambiguous card numbers', () => {
  const cards = [1, 2, 3, 6].map((number) => ({ number })) as Card[];
  const turns = [{ role: 'ai' as const, text: '#2 결제, #3 이미지' }];
  for (const q of ['이 중 미배정된 건?', '방금 말한 두 개 중 담당자는?', '그중에서']) {
    assert.deepEqual(priorCards(q, turns, cards), cards.slice(1, 3));
    assert.deepEqual(priorCards(q, turns, cards.slice(2)), []);
    assert.deepEqual(priorCards(q, turns, [...cards, cards[1]]), []);
  }
  assert.equal(priorCards('새로운 질문', turns, cards), null);
});

test('duplicate titles retain card IDs through a local schedule change', () => {
  const before = ['접수', '검토', '승인', '검토', '배포'].map((title, i) => ({
    id: 101 + i, title, days: i + 1, assigneeId: i + 10, note: '원본' + i, after: i ? [100 + i] : [],
  }));
  for (const q of ['1단계와 4단계를 동시에 해줘', '1, 4단계를 동시에 진행해줘', '1단계와 4단계 시작일을 같게 맞춰 줘', '1단계와 4단계가 동시에 시작되게 해줘']) {
    const next = matchSteps(before, parallelEdit(before, q)!, 'local');
    const slots = plan(next).slots;
    assert.equal(slots.get(101)?.start, slots.get(104)?.start);
    for (const s of next) {
      const old = before.find((b) => b.id === s.id)!;
      assert.deepEqual([s.days, s.assigneeId, s.note], [old.days, old.assigneeId, old.note]);
    }
  }
  const linked = before.map((s, i) => i === 3 ? { ...s, together: [103] } : s);
  assert.throws(() => parallelEdit(linked, '2단계와 3단계를 동시에 해줘'), /함께 시작/);
  assert.match(changedFields(before, before.slice(0, 4)), /삭제/);
});

test('asked who moved a card, the board answer is told that nobody keeps it, and not when asked who has it or how to move one', () => {
  for (const q of ['배포 체크리스트는 누가 완료로 옮겼어?', '#5 누가 옮긴 거야?', '이거 누가 완료 처리했어?']) assert.match(q, MOVED_BY, q);
  for (const q of ['누가 맡았어?', '누가 완료했어?', '카드 옮기려면?', '완료로 옮긴 카드는?']) assert.doesNotMatch(q, MOVED_BY, q);
});
