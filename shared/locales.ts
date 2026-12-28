/** UI languages; IDs are also the values persisted in account settings. */
export const LANGUAGES = [
  { id: 'ko', name: '한국어' }, { id: 'en', name: 'English' }, { id: 'ja', name: '日本語' },
  { id: 'de', name: 'Deutsch' }, { id: 'fr', name: 'Français' }, { id: 'es', name: 'Español' },
] as const;
export type Language = typeof LANGUAGES[number]['id'];
export const LANGUAGE_IDS = ['ko', 'en', 'ja', 'de', 'fr', 'es'] as const;
export type LanguageChoice = Language | 'auto';
export const isLanguage = (value: unknown): value is Language => LANGUAGE_IDS.includes(value as Language);
/** Use the first supported browser language, then Korean for existing installations. */
export function resolveLanguage(choice: string | null | undefined, preferred: readonly string[] = []): Language {
  if (isLanguage(choice)) return choice;
  for (const raw of preferred.flatMap(value => value.split(','))) {
    if (/;\s*q=0(?:\.0*)?\s*$/.test(raw)) continue;
    const tag = raw.split(';')[0].trim();
    const language = tag.toLowerCase().split(/[-_]/)[0];
    if (isLanguage(language)) return language;
  }
  return 'ko';
}
export const LANGUAGE_NAMES: Record<Language, string> = { ko: 'Korean', en: 'English', ja: 'Japanese', de: 'German', fr: 'French', es: 'Spanish' };

/** Keep structured command markers intact; only human-readable answers change language. */
export function languageInstruction(language: Language): string {
  return language === 'ko' ? '' : `\n\nResponse language: ${LANGUAGE_NAMES[language]}. Use this language for explanations and newly generated prose unless the user explicitly requests another language. Preserve all existing user-authored names, titles, quotations, numbers and dates verbatim. Keep required protocol markers, report headings, table column counts, JSON keys and command keywords unchanged, including 답:, 일반, 핵심, 보고, 실적, 계획, [개인 일정], [작업 요약], 다음에 할 일:, 이번 주:, 다음 주:. Keep calendar date headings in YYYY-MM-DD format. This language preference overrides instructions requesting Korean prose, but never changes the required output structure.`;
}
