import { utcDay } from './dates.ts';

/** New Year's Day, Buddha's birthday and Chuseok of the lunar calendar. After the last of these years only the solar holidays are known. */
const LUNAR: Record<number, [string, string, string]> = {
  2026: ['02-17', '05-24', '09-25'],
  2027: ['02-07', '05-13', '09-15'],
  2028: ['01-27', '05-02', '10-03'],
  2029: ['02-13', '05-20', '09-22'],
  2030: ['02-03', '05-09', '09-12'],
  2031: ['01-23', '05-28', '10-01'],
  2032: ['02-11', '05-16', '09-19'],
  2033: ['01-31', '05-06', '09-08'],
  2034: ['02-19', '05-25', '09-27'],
  2035: ['02-08', '05-15', '09-16'],
  2036: ['01-28', '05-03', '10-04'],
  2037: ['02-15', '05-22', '09-24'],
  2038: ['02-04', '05-11', '09-13'],
  2039: ['01-24', '04-30', '10-02'],
  2040: ['02-12', '05-18', '09-21'],
};

/** On which days a holiday is made up for with a later day: 0 for a Sunday, 6 for a Saturday. */
type MadeUp = readonly number[];
const NEVER: MadeUp = [];
const SUNDAY: MadeUp = [0];
const WEEKEND: MadeUp = [0, 6];

const SOLAR: [string, string, MadeUp][] = [
  ['01-01', '새해 첫날', NEVER],
  ['03-01', '삼일절', WEEKEND],
  ['05-01', '노동절', WEEKEND],
  ['05-05', '어린이날', WEEKEND],
  ['06-06', '현충일', NEVER],
  ['07-17', '제헌절', WEEKEND],
  ['08-15', '광복절', WEEKEND],
  ['10-03', '개천절', WEEKEND],
  ['10-09', '한글날', WEEKEND],
  ['12-25', '성탄절', WEEKEND],
];

const isWeekend = (date: string) => new Date(date).getUTCDay() % 6 === 0;
const addDays = (date: string, n: number) => utcDay(Date.parse(date) + n * 86_400_000);

const years = new Map<number, Map<string, string>>();

/** The public holidays of a year by date, as the Korean rules since 2026 have them. Elections and those that are declared for one time are not known here. */
export function holidaysOf(year: number): Map<string, string> {
  const known = years.get(year);
  if (known) return known;
  const all: [string, string, MadeUp][] = SOLAR.map(([day, name, madeUp]) => [`${year}-${day}`, name, madeUp]);
  if (LUNAR[year]) {
    const [newYear, buddha, chuseok] = LUNAR[year].map((day) => `${year}-${day}`);
    all.push([buddha, '부처님오신날', WEEKEND]);
    for (const [day, name] of [[newYear, '설날'], [chuseok, '추석']]) {
      for (const n of [-1, 0, 1]) all.push([addDays(day, n), n ? `${name} 연휴` : name, SUNDAY]);
    }
  }
  const days = new Map<string, string>();
  for (const [date, name] of all) days.set(date, days.has(date) ? `${days.get(date)}, ${name}` : name);
  for (const date of [...days.keys()].toSorted()) {
    const here = all.filter((h) => h[0] === date);
    if (!here.some((h) => h[2].includes(new Date(date).getUTCDay()) || (here.length > 1 && h[2].length))) continue;
    let next = date;
    do next = addDays(next, 1); while (days.has(next) || isWeekend(next));
    days.set(next, '대체공휴일');
  }
  years.set(year, days);
  return days;
}

/** The days off of the company by date, besides the public holidays. The server and the page set them. */
let companyDays = new Map<string, string>();
export const setCompanyHolidays = (days: { date: string; name: string }[]) => {
  companyDays = new Map(days.map((d) => [d.date, d.name]));
};

/** Whether the public holidays of Korea are days off: a feature that the 슈퍼관리자 may turn off, as elsewhere they are not. */
let hasKoreanHolidays = true;
export const setKoreanHolidays = (on: boolean) => {
  hasKoreanHolidays = on;
};

/** What holiday a date is, if any: a public one, a day off of the company, or both. */
export const holidayOn = (date: string): string | undefined =>
  [hasKoreanHolidays ? holidaysOf(Number(date.slice(0, 4))).get(date) : undefined, companyDays.get(date)].filter(Boolean).join(', ') || undefined;

/** Whether nobody works on a date: a weekend, a public holiday or a day off of the company. */
export const isFreeDay = (date: string): boolean => isWeekend(date) || !!holidayOn(date);
