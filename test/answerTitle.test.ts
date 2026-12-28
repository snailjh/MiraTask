import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerTitle } from '../web/src/answerTitle.ts';

test('a card kept from an answer is named by its first line, or by the question when that line only leads in', () => {
  assert.equal(answerTitle('PG 견적 합계는?', "첨부파일 'PG 계약 견적서.docx'에 따르면 월 합계는 330만원입니다."), "첨부파일 'PG 계약 견적서.docx'에 따르면 월 합계는 330만원입니다.");
  assert.equal(answerTitle('회의에서 결정한 것과 다음 할 일을 정리해 줘', '장애 회의록에 결정된 사항과 다음 할 일은 다음과 같습니다.\n\n결정된 사항:\n- 재시도 추가'), '회의에서 결정한 것과 다음 할 일');
  assert.equal(answerTitle('견적서의 건당 수수료는?', '건당 수수료는 다음과 같습니다.\n- 카드 2.9%'), '견적서의 건당 수수료는?');
  assert.equal(answerTitle('남은 일 알려 주세요', '남은 일:\n- 로그 수집'), '남은 일');
  assert.equal(answerTitle('뭐 해?', '- **로그 수집**을 먼저 하세요.'), '로그 수집을 먼저 하세요.');
  assert.equal(answerTitle('', '아래와 같아요'), '아래와 같아요', 'nothing better');
  assert.equal(answerTitle('x', '가'.repeat(100)), `${'가'.repeat(79)}…`);
});
