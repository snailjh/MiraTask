import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseNoticeText, sectionOf } from '../shared/changelog.ts';
import type { Ctx } from './ctx.ts';
import { pendingFile } from './launcher.ts';
import { teamLanguage } from './llm.ts';
import { putReleaseNotice } from './routes/announcement.ts';
import { isNewer } from './update.ts';

const DAYS = 86_400_000;
/** How long the notice of a new version stays up. */
const SHOWN = 3 * DAYS;

const setting = (x: Pick<Ctx, 'get'>, key: string) => x.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
const keep = (x: Pick<Ctx, 'run'>, key: string, value: string) => x.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value', key, value);

/** Whether the 슈퍼관리자 has the notes of each new version put up as a notice (관리 → 업데이트). */
export const releaseNoticeOn = (x: Pick<Ctx, 'get'>) => setting(x, 'releaseNotice') === '1';

/** What a version brings, in the language of the team where its changelog is translated, else in English. */
function notesOf(appDir: string, version: string, language: string): string | null {
  const read = (file: string) => (existsSync(file) ? sectionOf(readFileSync(file, 'utf8'), version)?.notes ?? null : null);
  return (language !== 'en' ? read(join(appDir, 'docs', 'changelog', `${language}.md`)) : null) ?? read(join(appDir, 'CHANGELOG.md'));
}

/**
 * Once a new version runs for good, its notes go up as a notice for everyone, where the 슈퍼관리자 wants that: at its
 * first start, by the Update button, by Docker or by hand. One put in place by the button is watched first (launcher.ts),
 * and may go back: its notice waits till it holds. The version said last is kept, so that each is said once.
 */
export function announceRelease(x: Pick<Ctx, 'all' | 'get' | 'run' | 'emit' | 'db'>, o: { version: string; appDir: string; dataDir: string; repo?: string; every?: number }) {
  const last = setting(x, 'lastVersion');
  const hasPeople = !!x.get('SELECT 1 FROM users LIMIT 1');
  // A server just installed has nothing new to tell; one older than this is told of what it got.
  if (!hasPeople || last === o.version || (last && !isNewer(o.version, last))) {
    keep(x, 'lastVersion', o.version);
    return Promise.resolve(false);
  }
  return new Promise<boolean>((done) => {
    const tell = () => {
      if (existsSync(pendingFile(o.dataDir))) return void setTimeout(tell, o.every ?? 5000).unref();
      keep(x, 'lastVersion', o.version);
      if (!releaseNoticeOn(x)) return done(false);
      const language = teamLanguage(x.db);
      const url = `https://github.com/${o.repo || 'snailjh/MiraTask'}/releases/tag/v${o.version}`;
      const text = releaseNoticeText(o.version, notesOf(o.appDir, o.version, language), language, url);
      done(putReleaseNotice(x, text, new Date(Date.now() + SHOWN).toISOString()));
    };
    tell();
  });
}
