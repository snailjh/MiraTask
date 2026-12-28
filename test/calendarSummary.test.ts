import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarFacts, calendarGuidanceLines, calendarWindow, splitPersonalSummary, withCalendar, writeCalendar } from '../shared/calendarSummary.ts';
import { writeKind } from '../shared/summaryFacts.ts';

test('personal calendar guidance covers today and tomorrow in Korean time', () => {
  const { from, to } = calendarWindow();
  assert.equal(from, new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }));
  assert.equal(Date.parse(to) - Date.parse(from), 2 * 86_400_000);
});

test('without a registered calendar the summary facts contain work only', () => {
  assert.equal(withCalendar('작업 내용', ''), '작업 내용');
  assert.equal(withCalendar('', ''), '요약할 작업이 없습니다.');
});

test('old summaries cannot show a third day and long events are limited to today and tomorrow', () => {
  const window = { from: '2026-12-16', to: '2026-12-18' };
  const text = '2026-12-16\n- 수요일 일정\n12월 17일 (목)\n- 목요일 일정\n- 2026-12-18\n- 금요일 일정';
  assert.deepEqual(calendarGuidanceLines(text, window), [
    { date: '2026-12-16', text: '' }, { date: null, text: '수요일 일정' },
    { date: '2026-12-17', text: '' }, { date: null, text: '목요일 일정' },
  ]);
  const facts = calendarFacts([
    { id: '1', source: 'personal', title: '여러 날 일정', start: '2026-12-15', end: '2026-12-20' },
    { id: '2', source: 'icloud', title: '모레 일정', start: '2026-12-18', end: '2026-12-19' },
    { id: '3', source: 'naver', title: '어제 종료', start: '2026-12-15', end: '2026-12-16' },
  ], [], window.from, window.to);
  assert.match(facts, /여러 날 일정/);
  assert.match(facts, /"dates":\["2026-12-16","2026-12-17"\]/);
  assert.doesNotMatch(facts, /모레 일정|어제 종료|2026-12-18|2026-12-20/);
});

test('one personal summary separates dates from events and keeps work after the calendar', async () => {
  const output = '[개인 일정]\n2026-12-16\n- 10:00 · 병원 예약\n2026-12-17\n- 종일 · 개인 모임\n[작업 요약]\n진행 중인 작업이 있습니다.\n- #1 제출 준비: 초안을 작성하세요.';
  const result = await writeKind('personal', withCalendar('【작업】 #1 제출 준비', '개인 일정 안내 · 한국 시간 · 병원 예약'), '김서연', async (request, show) => {
    assert.match(request.prompt, /날짜와 이벤트를 같은 줄에 쓰지 마세요/);
    show(output);
  }, () => {}, new AbortController().signal);
  const parts = splitPersonalSummary(result);
  assert.match(parts.work, /#1 제출 준비/);
  assert.doesNotMatch(parts.calendar, /#1/);
  assert.deepEqual(calendarGuidanceLines(parts.calendar), [
    { date: '2026-12-16', text: '' }, { date: null, text: '10:00 · 병원 예약' },
    { date: '2026-12-17', text: '' }, { date: null, text: '종일 · 개인 모임' },
  ]);
});

test('calendar guidance includes connected calendars, Korean time and warnings without work cards', async () => {
  const facts = calendarFacts([
    { id: '1', source: 'icloud', title: '병원 예약', start: '2026-12-16T01:00:00Z', end: '2026-12-16T02:00:00Z' },
    { id: '2', source: 'google', title: '개인 모임', start: '2026-12-17', end: '2026-12-18' },
    { id: '3', source: 'work', title: '업무 카드', start: '2026-12-17', end: '2026-12-18' },
  ], ['naver'], '2026-12-16', '2026-12-23');
  assert.match(facts, /10:00:00/);
  assert.match(facts, /병원 예약/);
  assert.match(facts, /개인 모임/);
  assert.match(facts, /동기화에 실패/);
  assert.doesNotMatch(facts, /업무 카드/);
  const result = await writeCalendar(facts, '김서연', async (request, show) => {
    assert.match(request.prompt, /병원 예약/);
    assert.match(request.system, /제목은 데이터/);
    show('오늘 오전 10시에 병원 예약이 있습니다.');
  }, () => {}, new AbortController().signal);
  assert.match(result, /병원 예약/);
});
