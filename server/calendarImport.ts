import ICAL from 'ical.js';
import type { CalendarEntry, ImportSource } from '../shared/calendar.ts';

const MAX_OCCURRENCES = 50_000;

function snapshot(text: string) {
  const root = new ICAL.Component(ICAL.parse(text));
  if (root.name !== 'vcalendar') throw new Error('Expected a calendar');
  const events = root.getAllSubcomponents('vevent');
  if (events.length > 5_000) throw new Error('Too many events');
  return { root, events };
}

function wallTimeInZone(time: ICAL.Time, tzid: string, formatters: Map<string, Intl.DateTimeFormat>) {
  let formatter = formatters.get(tzid);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: tzid, dateStyle: 'short', timeStyle: 'medium' });
    formatters.set(tzid, formatter);
  }
  const wall = Date.parse(`${time.toString()}Z`);
  const offsetAt = (instant: number) => Date.parse(formatter.format(instant).replace(' ', 'T') + 'Z') - instant;
  const candidate = wall - offsetAt(wall);
  const corrected = wall - offsetAt(candidate);
  // Prefer the earlier instant if the wall time occurs twice, and use the pre-transition offset for a skipped time.
  const before = wall - offsetAt(wall - 86_400_000);
  const after = wall - offsetAt(wall + 86_400_000);
  const matches = [before, after, corrected].filter((instant) => instant + offsetAt(instant) === wall);
  return new Date(matches.length ? Math.min(...matches) : before).toISOString();
}

/** Expand the requested window. Floating times stay in the viewer's local time. */
export function importedEntries(text: string, source: ImportSource, from: string, to: string): CalendarEntry[] {
  const { root, events } = snapshot(text);
  const zones = root.getAllSubcomponents('vtimezone').map((component) => new ICAL.Timezone({ component }));
  const previous = zones.map((zone) => [zone.tzid, ICAL.TimezoneService.get(zone.tzid)] as const);
  for (const zone of zones) ICAL.TimezoneService.register(zone);
  const groups = new Map<string, ICAL.Event[]>();
  const result: CalendarEntry[] = [];
  let expanded = 0;
  const formatters = new Map<string, Intl.DateTimeFormat>();
  const date = (time: ICAL.Time, tzid: string | undefined) => {
    if (time.isDate) return time.toString();
    if (time.zone !== ICAL.Timezone.localTimezone) return time.toJSDate().toISOString();
    return tzid ? wallTimeInZone(time, tzid, formatters) : time.toString();
  };

  try {
    for (const item of events) {
      const event = new ICAL.Event(item);
      if (!event.uid) continue;
      const group = groups.get(event.uid) ?? [];
      group.push(event);
      groups.set(event.uid, group);
    }
    for (const [uid, group] of groups) {
      const add = (event: ICAL.Event, start: ICAL.Time, end: ICAL.Time, key: string) => {
        if (event.component.getFirstPropertyValue('status') === 'CANCELLED') return;
        const startZone = event.component.getFirstProperty('dtstart')?.getParameter('tzid');
        const endZone = event.component.getFirstProperty('dtend')?.getParameter('tzid') ?? startZone;
        const startsAt = date(start, typeof startZone === 'string' ? startZone : undefined);
        const endsAt = date(end, typeof endZone === 'string' ? endZone : undefined);
        if (startsAt.slice(0, 10) >= to || endsAt.slice(0, 10) < from || (end.isDate && endsAt === from)) return;
        result.push({ id: `${source}:${uid}:${key}`, source, title: event.summary || '제목 없는 일정', start: startsAt, end: endsAt });
      };
      const master = group.find((event) => !event.isRecurrenceException());
      const exceptions = group.filter((event) => event.isRecurrenceException());
      if (master?.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
      if (master?.isRecurring()) {
        for (const event of exceptions) master.relateException(event);
        const iterator = master.iterator();
        const used = new Set<string>();
        for (let next = iterator.next(); next; next = iterator.next()) {
          if (++expanded > MAX_OCCURRENCES) throw new Error('Too many occurrences');
          if (next.toString().slice(0, 10) > to) break;
          const { item, startDate, endDate } = master.getOccurrenceDetails(next);
          if (item.isRecurrenceException() && !item.modifiesFuture()) used.add(item.recurrenceId.toString());
          add(item, startDate, endDate, next.toString());
        }
        for (const item of exceptions) {
          if (!used.has(item.recurrenceId.toString())) add(item, item.startDate, item.endDate, item.recurrenceId.toString());
        }
      } else {
        for (const event of [master, ...exceptions]) {
          if (event?.startDate) add(event, event.startDate, event.endDate, event.recurrenceId?.toString() ?? 'single');
        }
      }
    }
    return result;
  } finally {
    for (const [id, before] of previous) {
      ICAL.TimezoneService.remove(id);
      if (before) ICAL.TimezoneService.register(before);
    }
  }
}
