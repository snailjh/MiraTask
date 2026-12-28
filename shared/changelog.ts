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
