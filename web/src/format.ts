import * as source from '../../shared/format.ts';
import { getLanguage, t, messages } from './i18n.ts';
export * from '../../shared/format.ts';
export const PRIORITY_NAMES = messages(source.PRIORITY_NAMES);

export function formatDue(date: string): string {
  if (getLanguage() === 'ko') return source.formatDue(date);
  const days = source.daysUntil(date);
  if (Math.abs(days) <= 1) return new Intl.RelativeTimeFormat(getLanguage(), { numeric: 'auto' }).format(days, 'day');
  return new Intl.DateTimeFormat(getLanguage(), { month: 'short', day: 'numeric', ...(date.slice(0,4) !== source.today().slice(0,4) && { year: 'numeric' as const }), timeZone: 'UTC' }).format(new Date(date+'T00:00:00Z'));
}
export function formatDay(date: string): string {
  if (getLanguage() === 'ko') return source.formatDay(date);
  return new Intl.DateTimeFormat(getLanguage(), { month: 'short', day: 'numeric', weekday: 'short', ...(date.slice(0,4) !== source.today().slice(0,4) && { year: 'numeric' as const }), timeZone: 'UTC' }).format(new Date(date+'T00:00:00Z'));
}
export function formatTime(iso: string): string {
  if (getLanguage() === 'ko') return source.formatTime(iso);
  const minutes = Math.floor((Date.now() - Date.parse(iso))/60_000);
  if (minutes < 1) return t('방금');
  const relative = new Intl.RelativeTimeFormat(getLanguage(), { numeric: 'auto' });
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour');
  return new Date(iso).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
}
export const formatMonth = (date: string) => new Intl.DateTimeFormat(getLanguage(), { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date.slice(0,7)+'-01T00:00:00Z'));
export const weekdays = () => Array.from({length:7}, (_,i) => new Intl.DateTimeFormat(getLanguage(), { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026,0,4+i))));
/** Fixed system columns are UI labels; custom column names remain authored content. */
export const columnName = (name: string) => ['할 일', '시작 전', '진행 중', '완료'].includes(name) ? t(name) : name;
export const waitText = (before: {number:number;title:string}[]) => t('앞 단계를 먼저 완료해야 옮길 수 있습니다: {0}', {0:before.map(c=>`#${c.number} ${c.title}`).join(', ')});
export const formatMonthDay = (date: string) => new Intl.DateTimeFormat(getLanguage(), { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(date.slice(0,10)+'T00:00:00Z'));
/** A moment to tell apart from others close to it, such as backups: the date and the time to the second. */
export const formatMoment = (iso: string) => new Date(iso).toLocaleString(getLanguage(), { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
