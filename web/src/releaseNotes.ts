import { sectionOf } from '../../shared/changelog.ts';
import type { Language } from '../../shared/locales.ts';

// The notes of every version are in the page as it is built: the version running shows its own at once, without asking
// GitHub, whose release comes only after the server has it, and also where nothing is asked of GitHub. Each file is a
// part of its own, loaded only for the update screen, and only in the language of the page and in English.
const english = () => import('../../CHANGELOG.md?raw').then((m) => m.default);
const others = import.meta.glob<string>('../../docs/changelog/*.md', { query: '?raw', import: 'default' });

/** The notes of `version` in `language`, else in English; null where the build has none for it. */
export async function notesOfVersion(version: string, language: Language) {
  const own = others[`../../docs/changelog/${language}.md`];
  return (own && sectionOf(await own(), version)) || sectionOf(await english(), version);
}
