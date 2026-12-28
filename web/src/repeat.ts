import * as source from '../../shared/repeat.ts';
import { t, getLanguage, messages } from './i18n.ts';
export * from '../../shared/repeat.ts';
export const EVERY_NAME = messages(source.EVERY_NAME);
export const repeatWeekdays = () => Array.from({length:7}, (_,i) => new Intl.DateTimeFormat(getLanguage(), {weekday:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2026,0,5+i))));
export function repeatText(repeat: source.Repeat): string {
 if (getLanguage() === 'ko') return source.repeatText(repeat);
 const { every, on } = repeat;
 if (every === 'day') return t('매일 (근무일)');
 if (every === 'week') return t('매주 {0}', {0:repeatWeekdays()[on-1]});
 if (every === 'month') return t('매월 {0}일', {0:on});
 if (every === 'quarter') return t('분기마다 첫 달 {0}일', {0:on});
 const date = new Intl.DateTimeFormat(getLanguage(),{month:'long',day:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(2024,Math.floor(on/100)-1,on%100)));
 return t('매년 {0}', {0:date});
}
