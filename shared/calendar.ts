export const calendarSources = ['personal', 'google', 'naver', 'icloud', 'work'] as const;
export type CalendarSource = typeof calendarSources[number];
export type ImportSource = 'google' | 'naver' | 'icloud';
export type SyncStatus = { source: ImportSource; synced: number; failed: boolean };
export const syncMinutes = [0, 5, 15, 30, 60] as const;
export type CalendarSyncSettings = { minutes: number };

export interface CalendarEntry {
  id: string;
  source: CalendarSource;
  title: string;
  /** All-day entries use dates with an exclusive end. Timed entries use ISO instants. */
  start: string;
  end: string;
  href?: string;
  done?: boolean;
  /** Of a card: whether this is the day it starts or the day it is due, which the page says before its title. */
  mark?: 'start' | 'due';
}

export const calendarSourceNames: Record<CalendarSource, string> = {
  personal: '개인', google: '구글', naver: '네이버', icloud: 'iCloud', work: 'Mira 작업',
};
