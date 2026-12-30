import { applyLanguage } from './i18n.ts';
import { LANGUAGE_IDS } from '../../shared/locales.ts';
import { useSyncExternalStore } from 'react';
import type { Settings } from '../../shared/types.ts';
import { api } from './api.ts';
import { toast } from './ui.tsx';

/**
 * What someone has chosen for themselves is kept with their account, so that it follows them to every browser, and in
 * the browser as well: index.html reads the colors from there before anything has loaded.
 */

type Key = keyof Settings;
type Value<K extends Key> = NonNullable<Settings[K]>;

const KEYS: Record<Key, string> = { autoTranslate: 'mira.auto-translate', language: 'mira.language', theme: 'mira.theme', palette: 'mira.palette', reportScope: 'mira.report-scope', reportForm: 'mira.report-form', processView: 'mira.processView', aiSummaries: 'mira.ai-summaries', noticeMail: 'mira.notice-mail', miraMemory: 'mira.mira-memory' };
const CHOICES: { [K in Key]: Value<K>[] } = { autoTranslate: [false, true], language: ['auto', ...LANGUAGE_IDS], theme: ['auto', 'light', 'dark'], palette: ['basic', 'brand'], reportScope: ['all', 'mine'], reportForm: ['cards', 'work'], processView: ['flow', 'time'], aiSummaries: [true, false], noticeMail: [false, true], miraMemory: [true, false] };
/** What someone has before they choose: the brand's colors, dark. Not kept in the browser, where its absence says it. */
const DEFAULTS: { [K in Key]: Value<K> } = { autoTranslate: false, language: 'auto', theme: 'dark', palette: 'brand', reportScope: 'all', reportForm: 'cards', processView: 'flow', aiSummaries: true, noticeMail: false, miraMemory: true };
const defaultOf = <K extends Key>(key: K) => DEFAULTS[key];
/** Whose settings the browser keeps. A browser from before they were kept with the account has none. */
const OWNER = 'mira.settings-of';

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
export const onSettingsChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
addEventListener('storage', (e) => Object.values(KEYS).includes(e.key ?? '') && changed()); // chosen in another tab

/** What the browser has, if it is one of the choices. */
const kept = <K extends Key>(key: K) => {
  const raw = localStorage.getItem(KEYS[key]);
  return raw === null ? undefined : CHOICES[key].find(value => String(value) === raw);
};
export const getSetting = <K extends Key>(key: K): Value<K> => kept(key) ?? defaultOf(key);

/** Keeps it in the browser; true when that changed it. */
function keep<K extends Key>(key: K, value: Value<K>): boolean {
  const raw = value === defaultOf(key) ? null : String(value);
  if (localStorage.getItem(KEYS[key]) === raw) return false;
  if (raw === null) localStorage.removeItem(KEYS[key]);
  else localStorage.setItem(KEYS[key], raw);
  return true;
}

/** Changes on their way to the server, which would answer without them meanwhile. */
let saving = 0;
function save(settings: Settings, isQuiet = false) {
  saving++;
  api('PATCH', '/me/settings', settings)
    .catch(() => isQuiet || toast('설정을 서버에 저장하지 못했습니다. 이 브라우저에서는 그대로 쓰입니다.'))
    .finally(() => saving--);
}

export function setSetting<K extends Key>(key: K, value: Value<K>) {
  if (keep(key, value)) changed();
  save({ [key]: value });
}

/** A setting, on screen: it changes when it is chosen here, in another tab, or on another computer. */
export const useSetting = <K extends Key>(key: K): Value<K> => useSyncExternalStore(onSettingsChange, () => getSetting(key));

/**
 * Takes the settings that the server keeps for who has logged in. What a browser from before has chosen, and the
 * server does not have yet, goes to the server once.
 */
export function adopt(userId: number, settings: Settings) {
  if (saving) return;
  const isOld = localStorage.getItem(OWNER) === null;
  const known: Settings = {};
  let isChanged = false;
  for (const key of Object.keys(KEYS) as Key[]) {
    const here = kept(key);
    if (settings[key] === undefined && isOld && here !== undefined) Object.assign(known, { [key]: here });
    isChanged = keep(key, settings[key] ?? (isOld ? here : undefined) ?? defaultOf(key)) || isChanged;
  }
  localStorage.setItem(OWNER, String(userId));
  if (Object.keys(known).length) save(known, true);
  if (isChanged) changed();
}

void applyLanguage(getSetting('language'));
onSettingsChange(() => void applyLanguage(getSetting('language')));
