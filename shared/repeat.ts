/** Processes that run by themselves every working day, week, month, quarter or year. Days are written YYYY-MM-DD. */
import { shiftDate, workday } from './process.ts';

export const REPEATS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type Every = (typeof REPEATS)[number];

/**
 * How often, and on which day: for a day always 1, as it is every working day, for a week 1 to 7 from Monday, for a month the day of the month, for a quarter the day
 * of its first month, and for a year the month and the day as MMDD.
 */
export interface Repeat {
  every: Every;
  on: number;
}

export const EVERY_NAME: Record<Every, string> = { day: '매일 (근무일)', week: '매주', month: '매월', quarter: '분기마다', year: '매년' };
export const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];

/** Whether `on` is a day that `every` can fall on. */
export function isRepeat({ every, on }: Repeat): boolean {
  if (!Number.isInteger(on)) return false;
  if (every === 'day') return on === 1;
  if (every === 'week') return on >= 1 && on <= 7;
  if (every !== 'year') return on >= 1 && on <= 31;
  const [month, day] = [Math.floor(on / 100), on % 100];
  // As in a leap year: the 29th of February is the 28th in the others.
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(2024, month, 0)).getUTCDate();
}

/** In words, as 매주 월요일 or 분기마다 첫 달 1일. */
export function repeatText({ every, on }: Repeat): string {
  if (every === 'day') return '매일 (근무일)';
  if (every === 'week') return `매주 ${WEEKDAYS[on - 1]}요일`;
  if (every === 'month') return `매월 ${on}일`;
  if (every === 'quarter') return `분기마다 첫 달 ${on}일`;
  return `매년 ${Math.floor(on / 100)}월 ${on % 100}일`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const parts = (date: string) => date.split('-').map(Number) as [number, number, number];
const toDate = (date: string) => new Date(`${date}T00:00:00Z`);
const fromDate = (d: Date) => d.toISOString().slice(0, 10);

/** Day `day` of a month, or the month's last day when the month is shorter, as the 31st in February. */
function inMonth(year: number, month: number, day: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(Math.min(day, last))}`;
}

/** The day it falls on in the week, month, quarter or year that `date` is in. */
function within({ every, on }: Repeat, date: string): string {
  const [year, month] = parts(date);
  if (every === 'week') {
    const d = toDate(date);
    const monday = d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000;
    return fromDate(new Date(monday + (on - 1) * 86_400_000));
  }
  if (every === 'month') return inMonth(year, month, on);
  if (every === 'quarter') return inMonth(year, month - ((month - 1) % 3), on);
  return inMonth(year, Math.floor(on / 100), on % 100);
}

/** A day in the period `by` periods away from the one that `date` is in. */
function away({ every }: Repeat, date: string, by: 1 | -1): string {
  const [year, month] = parts(date);
  if (every === 'week') return fromDate(new Date(toDate(date).getTime() + by * 7 * 86_400_000));
  const months = (every === 'month' ? 1 : every === 'quarter' ? 3 : 12) * by;
  const index = year * 12 + month - 1 + months;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`;
}

/** The first day on or after `from` that it falls on. */
export function nextRun(repeat: Repeat, from: string): string {
  if (repeat.every === 'day') return workday(from, 0);
  const here = within(repeat, from);
  return here >= from ? here : within(repeat, away(repeat, from, 1));
}

/** The last day on or before `to` that it falls on. */
export function lastRun(repeat: Repeat, to: string): string {
  if (repeat.every === 'day') return workday(to, 0) === to ? to : shiftDate(to, -1);
  const here = within(repeat, to);
  return here <= to ? here : within(repeat, away(repeat, to, -1));
}

/** The day after. */
export const dayAfter = (date: string) => fromDate(new Date(toDate(date).getTime() + 86_400_000));

/** What is made on that day is called: the name of the process, and the week, month, quarter or year. */
export function runName(name: string, every: Every, date: string): string {
  const [year, month, day] = parts(date);
  if (every === 'day' || every === 'week') return `${name} ${month}월 ${day}일`;
  if (every === 'month') return `${name} ${year}년 ${month}월`;
  if (every === 'quarter') return `${name} ${year}년 ${Math.floor((month - 1) / 3) + 1}분기`;
  return `${name} ${year}년`;
}
