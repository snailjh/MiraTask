/** Days are written YYYY-MM-DD. */

/** The day of a moment where this computer is: what people call today. */
export const localDay = (time = new Date()) =>
  [time.getFullYear(), time.getMonth() + 1, time.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

/** The day of a moment in UTC. Plans count days from midnight UTC, so that adding days never meets summer time. */
export const utcDay = (time: Date | number) => new Date(time).toISOString().slice(0, 10);

/** A span of days that a question names, as people say it, with its first and last day in it. */
export interface Period {
  /** How it is called, such as 지난주. */
  said: string;
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
export const addDays = (day: string, n: number) => utcDay(Date.parse(day) + n * DAY_MS);
/** Monday 0 to Sunday 6: a week here begins on Monday. */
const weekdayOf = (day: string) => (new Date(day).getUTCDay() + 6) % 7;
const lastOfMonth = (year: number, month: number) => utcDay(Date.UTC(year, month, 0));
const pad = (n: number) => String(n).padStart(2, '0');
/** Numbers as they are said: 2, 두, 이틀. */
const COUNT: Record<string, number> = { 한: 1, 하루: 1, 두: 2, 이틀: 2, 세: 3, 사흘: 3, 네: 4, 나흘: 4, 다섯: 5, 닷새: 5, 여섯: 6, 엿새: 6, 일곱: 7, 이레: 7, 여덟: 8, 아홉: 9, 열: 10 };
const countOf = (said: string) => (/^\d+$/.test(said) ? Number(said) : COUNT[said]);
const WEEKDAYS = '월화수목금토일';

/**
 * The days that a question asks about, such as 지난주 or 최근 7일, counted from `today`; null when it names none.
 * Weeks begin on Monday. A month or a day without the year is the last one that was, unless it is still to come soon.
 */
export function periodOf(question: string, today = localDay()): Period | null {
  const q = question.replace(/\s+/g, '');
  const [year, month] = today.split('-').map(Number);
  const week = (n: number) => addDays(today, 7 * n - weekdayOf(today));
  const weekOf = (n: number, said: string): Period => ({ said, from: week(n), to: addDays(week(n), 6) });
  const monthOf = (y: number, m: number, said: string): Period => ({ said, from: `${y}-${pad(m)}-01`, to: lastOfMonth(y, m) });
  const back = (days: number, said: string): Period => ({ said, from: addDays(today, 1 - days), to: today });
  const dayOf = (n: number, said: string): Period => ({ said, from: addDays(today, n), to: addDays(today, n) });
  // A day or a month without its year: this year's, unless that is more than two months ahead.
  const yearOf = (m: number, d = 1) => (Date.parse(`${year}-${pad(m)}-${pad(d)}`) - Date.parse(today) > 61 * DAY_MS ? year - 1 : year);
  const named = (m: number, d: number) => `${yearOf(m, d)}-${pad(m)}-${pad(d)}`;
  const span = /(\d{1,2})월(\d{1,2})일(?:부터|에서|~|-)(?:(\d{1,2})월)?(\d{1,2})일/.exec(q);
  if (span) {
    const [, m1, d1, m2, d2] = span.map(Number);
    return { said: `${m1}월 ${d1}일부터 ${m2 || m1}월 ${d2}일까지`, from: named(m1, d1), to: named(m2 || m1, d2) };
  }
  const day = /(\d{1,2})월(\d{1,2})일/.exec(q);
  if (day) return { said: `${Number(day[1])}월 ${Number(day[2])}일`, from: named(+day[1], +day[2]), to: named(+day[1], +day[2]) };
  // With a number always: 최근 3일, 지난 2주, 사흘 동안. Not 한동안, which is no number of days.
  const recent = /(?:최근|지난)(\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)(일|주|달|개월)/.exec(q)
    ?? /(?:(\d+|한|두|세|네)(일|주|달|개월)|(하루|이틀|사흘|나흘|닷새|엿새|이레))(?:동안|간|사이)/.exec(q);
  if (recent) {
    const n = countOf(recent[1] ?? recent[3]);
    const unit = recent[2] ?? '일';
    if (n) {
      if (unit === '일') return back(n, `최근 ${n}일`);
      if (unit === '주') return back(7 * n, `최근 ${n}주`);
      return back(30 * n, `최근 ${n}개월`);
    }
  }
  if (/최근일주일|지난일주일|일주일(?:동안|간|사이)|최근한주/.test(q)) return back(7, '최근 7일');
  if (/지지난주|저저번주/.test(q)) return weekOf(-2, '지지난주');
  if (/(?:지난|저번)주말/.test(q)) return { said: '지난 주말', from: addDays(week(-1), 5), to: addDays(week(-1), 6) };
  if (/(?:이번)?주말/.test(q)) return { said: '이번 주말', from: addDays(week(0), 5), to: addDays(week(0), 6) };
  const weekday = /(지난|저번|이번|다음)?주?([월화수목금토일])요일/.exec(q);
  if (weekday) {
    const n = { 지난: -1, 저번: -1, 다음: 1 }[weekday[1] as string] ?? 0;
    const at = addDays(week(n), WEEKDAYS.indexOf(weekday[2]));
    return { said: `${weekday[1] ? (n < 0 ? '지난주 ' : n > 0 ? '다음 주 ' : '이번 주 ') : ''}${weekday[2]}요일`, from: at, to: at };
  }
  // Not 주요, 주제, 주문 or 주소, which the words run into once the spaces are gone; nor 금주 or 전주, as in 지금 주요.
  if (/(?:지난|저번)주(?!요|제|문|소)/.test(q)) return weekOf(-1, '지난주');
  if (/이번주(?!요|제|문|소)/.test(q)) return weekOf(0, '이번 주');
  if (/(?:다음|담)주(?!요|제|문|소)/.test(q)) return weekOf(1, '다음 주');
  if (/(?:지난|저번)달|전월|지난월/.test(q)) return month === 1 ? monthOf(year - 1, 12, '지난달') : monthOf(year, month - 1, '지난달');
  if (/이번달|이달|금월/.test(q)) return monthOf(year, month, '이번 달');
  if (/다음달/.test(q)) return month === 12 ? monthOf(year + 1, 1, '다음 달') : monthOf(year, month + 1, '다음 달');
  const monthNamed = /(\d{1,2})월(?!\d|일)/.exec(q);
  if (monthNamed && +monthNamed[1] >= 1 && +monthNamed[1] <= 12) return monthOf(yearOf(+monthNamed[1]), +monthNamed[1], `${+monthNamed[1]}월`);
  if (/작년|지난해|전년/.test(q)) return { said: '작년', from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  if (/올해|금년|이번해/.test(q)) return { said: '올해', from: `${year}-01-01`, to: `${year}-12-31` };
  if (/그제|그저께/.test(q)) return dayOf(-2, '그저께');
  if (/어제/.test(q)) return dayOf(-1, '어제');
  if (/오늘/.test(q)) return dayOf(0, '오늘');
  if (/내일/.test(q)) return dayOf(1, '내일');
  if (/모레/.test(q)) return dayOf(2, '모레');
  return null;
}

/** How long ago or ahead a day is from `today`, as said in a line: 오늘, 어제, 4일 전, 3일 뒤. */
export function daysFrom(day: string, today = localDay()): string {
  const n = Math.round((Date.parse(day) - Date.parse(today)) / DAY_MS);
  return n === 0 ? '오늘' : n === -1 ? '어제' : n === 1 ? '내일' : n < 0 ? `${-n}일 전` : `${n}일 뒤`;
}
