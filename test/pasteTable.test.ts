import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlOfRows, rowsOfTabs, withoutWidths } from '../web/src/pasteTable.ts';

test('cells copied as text with tabs between them are read as the rows of a table', () => {
  assert.deepEqual(rowsOfTabs('이름\t부서\n김철수\t개발팀\r\n이영희\t기획팀\n'), [['이름', '부서'], ['김철수', '개발팀'], ['이영희', '기획팀']]);
  // Excel puts a cell with line breaks, tabs or quotes in it in quotes, with "" for a quote.
  assert.deepEqual(rowsOfTabs('항목\t메모\n매출\t"합계 2,700\n(잠정)"\n비고\t"그가 ""좋다""고\t함"'), [['항목', '메모'], ['매출', '합계 2,700\n(잠정)'], ['비고', '그가 "좋다"고\t함']]);
  // A quote inside a cell is a letter.
  assert.deepEqual(rowsOfTabs('키\t5"\n값\t6'), [['키', '5"'], ['값', '6']]);
  // Empty cells are cells; empty rows at the end are none.
  assert.deepEqual(rowsOfTabs('\t1월\n매출\t\n\n'), [['', '1월'], ['매출', '']]);
  // Not a table: one line, one column, rows of other widths, or lines put in by tabs as code is.
  for (const text of ['가\t나', '가\n나', '가\t나\n다', '\tgcc a.c\n\tgcc b.c', '그냥 글입니다']) assert.equal(rowsOfTabs(text), null, text);
  assert.equal(htmlOfRows([['<b>', 'a\nb']]), '<table><tr><td><p>&lt;b&gt;</p></td><td><p>a</p><p>b</p></td></tr></table>');
});

test('a pasted table lets go of the widths of its columns where it was copied from', () => {
  const cell = (colwidth: number[] | null) => ({ type: 'tableCell', attrs: { colspan: 1, rowspan: 2, colwidth, align: 'right' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }] });
  const table = { type: 'table', content: [{ type: 'tableRow', content: [cell([72]), { ...cell([54]), type: 'tableHeader' }] }] };
  assert.deepEqual(withoutWidths(table), { type: 'table', content: [{ type: 'tableRow', content: [cell(null), { ...cell(null), type: 'tableHeader' }] }] });
  const text = { type: 'paragraph', content: [{ type: 'text', text: '가' }] };
  assert.deepEqual(withoutWidths(text), text);
});
