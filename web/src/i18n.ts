import { type Language, resolveLanguage } from '../../shared/locales.ts';

const preferred = () => typeof window === 'undefined' ? [] : navigator.languages;
let language = resolveLanguage(typeof localStorage === 'undefined' ? null : localStorage.getItem('mira.language'), preferred());
const listeners = new Set<() => void>();
export const getLanguage = () => language;
export const subscribeLanguage = (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); };

// The words of each language are a file of their own, loaded when that language is chosen: the page that one who reads
// Korean opens has none of them.
const files: Record<Exclude<Language, 'ko'>, () => Promise<{ default: Record<string, string> }>> = {
  en: () => import('./locales/en.ts'),
  ja: () => import('./locales/ja.ts'),
  de: () => import('./locales/de.ts'),
  fr: () => import('./locales/fr.ts'),
  es: () => import('./locales/es.ts'),
};
const words: Partial<Record<Language, Record<string, string>>> = { ko: {} };
const loading = new Map<Language, Promise<void>>();
/** Loads the words of a language. One that cannot be loaded leaves the page in Korean. */
export const loadLanguage = (next: Language): Promise<void> =>
  words[next]
    ? Promise.resolve()
    : loading.get(next) ?? loading.set(next, files[next as Exclude<Language, 'ko'>]().then((m) => void (words[next] = m.default), () => void loading.delete(next))).get(next)!;
/** Loads the words of the language the page starts in, which the page waits for before it shows anything. */
export const languageReady = () => loadLanguage(language);

let chosen: Language = language;
/** Changes the language once its words are loaded, so that the page does not show Korean for a moment in between. */
export async function applyLanguage(choice: string) {
  const next = resolveLanguage(choice, preferred());
  chosen = next;
  await loadLanguage(next);
  if (chosen !== next) return; // another was chosen in the meantime
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  if (language === next) return;
  language = next;
  listeners.forEach((fn) => fn());
}
if (typeof document !== 'undefined') document.documentElement.lang = language;

/** Source messages are Korean. Values come only from UI code, never user content. */
export function t(source: string, values: Record<string, unknown> = {}): string {
  const key = source.trim().replace(/\s+/g, ' ');
  const translated = language === 'ko' ? undefined : words[language]?.[key];
  const text = language === 'ko' || translated === undefined ? source : (source.match(/^\s+/)?.[0] ?? '') + translated + (source.match(/\s+$/)?.[0] ?? '');
  return text.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? String(values[key]) : match);
}
/** What the server answered with an error, said in the language of the page: with its values put in, if it has them. */
export const serverText = (data: { error?: string; template?: string; values?: Record<string, unknown> } | null | undefined, fallback: string) =>
  t(data?.template ?? data?.error ?? fallback, data?.values ?? {});
/** Static UI label tables stay live when the account language changes. */
const tables = new WeakMap<object, object>();
export function messages<T extends object>(source: T): T {
  if (tables.has(source)) return tables.get(source) as T;
  const proxy = new Proxy(source, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver);
    return typeof value === 'string' ? t(value) : value && typeof value === 'object' ? messages(value) : value;
  } });
  tables.set(source, proxy);
  return proxy;
}
