import type { Language } from './locales.ts';

/**
 * The part of a changelog under one version, as CHANGELOG.md and docs/changelog write it: `## [0.2.11] - 2026-12-29`,
 * then its items, up to the next version. Null where the version is not in it, or has nothing under it.
 */
export function sectionOf(text: string, version: string): { notes: string; date: string | null } | null {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## ['));
  const notes = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  return notes ? { notes, date: /\] - (\d{4}-\d{2}-\d{2})/.exec(lines[start])?.[1] ?? null } : null;
}


/** The first line of the notice of a new version, in the language of the team. */
const UPDATED: Record<Language, string> = {
  ko: 'Mira Task {0}(으)로 업데이트했습니다.',
  en: 'Mira Task was updated to {0}.',
  ja: 'Mira Task を {0} にアップデートしました。',
  de: 'Mira Task wurde auf {0} aktualisiert.',
  fr: 'Mira Task a été mis à jour en {0}.',
  es: 'Mira Task se ha actualizado a {0}.',
};

/** The items of a section of the changelog as plain lines: without the marks of Markdown, an item on one line each. */
export function itemsOf(notes: string): string[] {
  const items: string[] = [];
  for (const line of notes.split('\n')) {
    if (/^[-*] /.test(line)) items.push(line.slice(2).trim());
    else if (line.trim() && items.length) items[items.length - 1] += ` ${line.trim()}`;
  }
  return items.map((i) => i.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'));
}

/**
 * The notice of a new version: that it is in place, then what it brings, as many items as fit in `max` characters, and
 * where the rest is to read.
 */
export function releaseNoticeText(version: string, notes: string | null, language: Language, url: string, max = 500): string {
  const head = UPDATED[language].replace('{0}', version);
  const tail = `\n${url}`;
  let text = head;
  const items = notes ? itemsOf(notes) : [];
  for (const [i, item] of items.entries()) {
    const line = `\n· ${item}`;
    const room = max - text.length - tail.length;
    if (line.length <= room) { text += line; continue; }
    // The first item at least, cut, so that the notice says something of what is new.
    if (i === 0 && room > 20) text += `${line.slice(0, room - 1)}…`;
    else if (text.length + 2 + tail.length <= max) text += '\n…';
    break;
  }
  return text + tail;
}
