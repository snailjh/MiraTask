import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getSchema } from '@tiptap/core';
import { Node as BlockNode } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { chartOf, extrasOf, levelHeadings, lostNumbers, plainSymbols, withoutPictures, withoutTitle, withPictures } from '../web/src/livenote/tidy.ts';

// The body's own extensions draw pictures in the page, which there is none of here.
const Picture = BlockNode.create({ name: 'image', group: 'block', atom: true, addAttributes: () => ({ file: { default: null }, name: { default: '' } }) });
const schema = getSchema([StarterKit.configure({ heading: { levels: [2, 3, 4] } }), TableKit, Picture]);
const p = (text: string) => schema.node('paragraph', null, text ? schema.text(text) : undefined);
const table = (rows: string[][]) =>
  schema.node('table', null, rows.map((row, r) => schema.node('tableRow', null, row.map((cell) => schema.node(r ? 'tableCell' : 'tableHeader', null, [p(cell)])))));

test('a first heading that only repeats the card title goes, and what it adds stays as a line', () => {
  assert.equal(withoutTitle('# 3분기 광고 리뷰\n\n## 성과', '3분기 광고 리뷰'), '## 성과');
  assert.equal(withoutTitle('## 3분기 광고 리뷰 (회의 메모 9/30)\n\n### 성과', '3분기 광고 리뷰'), '회의 메모 9/30\n\n### 성과');
  assert.equal(withoutTitle('## 현재 문제점\n\n글', '신입 온보딩 개선'), '## 현재 문제점\n\n글', 'another heading stays');
  assert.equal(withoutTitle('첫 문단\n\n## 3분기 광고 리뷰', '3분기 광고 리뷰'), '첫 문단\n\n## 3분기 광고 리뷰', 'only a heading on the first line');
});

test('headings start at ## and keep their steps, down to ####', () => {
  assert.equal(levelHeadings('# 대\n## 중\n### 소\n#### 더'), '## 대\n### 중\n#### 소\n#### 더');
  assert.equal(levelHeadings('## 대\n### 중'), '## 대\n### 중');
  assert.equal(levelHeadings('### 중\n#### 소'), '## 중\n### 소');
  assert.equal(levelHeadings('```\n# 주석\n```\n## 대'), '```\n# 주석\n```\n## 대', 'not in code');
});

test('TeX arrows and signs become characters', () => {
  assert.equal(plainSymbols('반려 시 $\\rightarrow$ 초안, 월 10만원 $\\times$ 5명, $\\alpha$'), '반려 시 → 초안, 월 10만원 × 5명, $\\alpha$');
});

test('numbers the tidied body lost are told', () => {
  assert.deepEqual(lostNumbers('7월 320만원, 1200원, 3.2%', '7월 320만원 1,200원'), [3.2]);
});

test('a table with numbers of one kind down its rows makes a chart: by time a line, else bars, shares a pie', () => {
  const months = JSON.parse(chartOf(table([['구분', '광고비', '전환'], ['7월', '320만원', '84건'], ['8월', '410만원', '97건'], ['9월', '380만원', '121건']]), '성과')!);
  assert.deepEqual(months, { type: 'line', title: '성과', unit: '만원', labels: ['7월', '8월', '9월'], datasets: [{ label: '광고비', data: [320, 410, 380] }] });
  const turned = JSON.parse(chartOf(table([['구분', '7월', '8월', '9월'], ['광고비', '320만원', '410만원', '380만원'], ['전환', '84건', '97건', '121건']]), '')!);
  assert.deepEqual([turned.type, turned.labels, turned.datasets[0].data], ['line', ['7월', '8월', '9월'], [320, 410, 380]], 'months across the top');
  const channels = JSON.parse(chartOf(table([['채널', '비용', '전환율'], ['네이버', '850원', '3.2%'], ['인스타', '420원', '1.1%'], ['유튜브', '1,200원', '2.4%']]), '')!);
  assert.deepEqual([channels.type, channels.unit, channels.datasets[0].data], ['bar', '원', [850, 420, 1200]]);
  const share = JSON.parse(chartOf(table([['항목', '비율'], ['식비', '50%'], ['교통', '30%'], ['기타', '20%']]), '예산')!);
  assert.equal(share.type, 'pie');
  assert.equal(chartOf(table([['이름', '역할'], ['김', '개발'], ['박', '디자인'], ['이', '기획']]), ''), null, 'no numbers');
  assert.equal(chartOf(table([['월', '비용'], ['7월', '3'], ['8월', '4']]), ''), null, 'two rows say little');
});

test('charts for tables and diagrams for steps that branch, each below its part, at most two of each', () => {
  const steps = (items: string[]) => schema.node('orderedList', null, items.map((t) => schema.node('listItem', null, [p(t)])));
  const numbers = table([['월', '건수'], ['1월', '3'], ['2월', '5'], ['3월', '8']]);
  const blocks = [
    schema.node('heading', { level: 2 }, schema.text('승인 절차')),
    steps(['초안 작성', '팀장 검토, 반려되면 다시 초안으로', '승인되면 재무팀 제출']),
    steps(['준비', '교육', '회고']),
    numbers,
    schema.node('codeBlock', { language: 'chart' }, schema.text('{}')),
    numbers,
  ];
  const extras = extrasOf(blocks);
  assert.deepEqual(extras.map((e) => [e.kind, e.after]), [['diagram', 1], ['chart', 5]], 'steps without branches and a table already charted get nothing');
  assert.equal(extras[0].source.length, 2, 'with its heading');
});

test('pictures, which the model cannot see, come back where it left their lines, and at the end when it left them out', () => {
  const pic = (file: string) => schema.node('image', { file, name: `${file}.png` });
  const doc = schema.node('doc', null, [p('위'), pic('a'), p('아래'), pic('b')]);
  const { doc: seen, pictures } = withoutPictures(doc);
  assert.deepEqual(seen.content.content.map((b) => b.textContent), ['위', '[그림 1]', '아래', '[그림 2]']);
  const back = withPictures([p('정리한 글'), p('[그림 1]'), p('끝')], pictures, schema);
  assert.deepEqual(back.map((b) => b.attrs.file ?? b.textContent), ['정리한 글', 'a', '끝', 'b']);
  const inline = withPictures([p('설명 [그림 2] 입니다')], pictures, schema);
  assert.deepEqual(inline.map((b) => b.attrs.file ?? b.textContent), ['설명  입니다', 'b', 'a']);
});
