import { useSyncExternalStore } from 'react';

// A bell for a request to talk, a mention, or a message, chosen under 계정 설정 → 소리. Kept on each computer, as the
// notices of the browser are, so that the one at the office rings and the laptop at home need not. The sounds are made
// here with Web Audio: no files to load, and nothing anyone else made.

export type SoundKind = 'request' | 'mention' | 'message';
export type Tone = 'bell' | 'chime' | 'soft';
export interface SoundSettings {
  request: boolean;
  mention: boolean;
  message: boolean;
  tone: Tone;
  /** 0 to 1. */
  volume: number;
}

const KEY = 'mira.sounds';
const DEFAULTS: SoundSettings = { request: true, mention: true, message: false, tone: 'bell', volume: 0.6 };
export const TONES: Tone[] = ['bell', 'chime', 'soft'];

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
if (typeof window !== 'undefined') addEventListener('storage', (e) => e.key === KEY && (cached = null, changed()));

let cached: SoundSettings | null = null;
/** What is chosen on this computer, each part checked, so that a broken value is the default instead. */
export function getSounds(): SoundSettings {
  if (cached) return cached;
  let raw: Partial<SoundSettings> = {};
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SoundSettings>;
  } catch {}
  const flag = (k: SoundKind) => (typeof raw[k] === 'boolean' ? raw[k] : DEFAULTS[k]);
  cached = {
    request: flag('request'), mention: flag('mention'), message: flag('message'),
    tone: TONES.includes(raw.tone as Tone) ? raw.tone as Tone : DEFAULTS.tone,
    volume: typeof raw.volume === 'number' && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : DEFAULTS.volume,
  };
  return cached;
}
export const useSounds = () => useSyncExternalStore(subscribe, getSounds);
export function setSounds(change: Partial<SoundSettings>) {
  cached = { ...getSounds(), ...change };
  localStorage.setItem(KEY, JSON.stringify(cached));
  changed();
}

// The browser lets a page make sound only after someone has clicked or typed in it: the first of those wakes it.
let audio: AudioContext | null = null;
const wake = () => {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch {}
};
if (typeof window !== 'undefined') {
  for (const event of ['pointerdown', 'keydown']) addEventListener(event, wake, { capture: true, passive: true });
}

/** One partial of a sound: a sine that starts at once and dies away. */
function partial(ctx: AudioContext, out: AudioNode, at: number, frequency: number, level: number, length: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(out);
  osc.start(at);
  osc.stop(at + length + 0.05);
}

/** Plays a tone now, as loud as chosen; nothing where the page may not make sound yet. */
export function playTone(tone: Tone, volume: number) {
  wake();
  if (!audio || audio.state !== 'running' || volume <= 0) return;
  const out = audio.createGain();
  out.gain.value = volume * 0.5;
  out.connect(audio.destination);
  const t = audio.currentTime + 0.01;
  if (tone === 'bell') {
    // A small bell: a fundamental, and the partials above it that make it ring.
    partial(audio, out, t, 880, 0.6, 1.4);
    partial(audio, out, t, 880 * 2.76, 0.18, 0.6);
    partial(audio, out, t, 880 * 5.4, 0.06, 0.3);
  } else if (tone === 'chime') {
    // Two notes, a fifth apart.
    partial(audio, out, t, 659.25, 0.5, 0.9);
    partial(audio, out, t + 0.16, 987.77, 0.5, 1.1);
  } else {
    partial(audio, out, t, 523.25, 0.5, 0.35);
  }
}

const RUNG = 'mira.sounds-rung';
/** What came in together rings once. */
const QUIET = 1500;
/**
 * Rings for something that came in, where that kind rings. `tag` names it: of the tabs of Mira Task open in this
 * browser, which all see it come in, only the first rings.
 */
export function ring(kind: SoundKind, tag: string) {
  const s = getSounds();
  if (!s[kind]) return;
  const once = () => {
    let rung: { tags: string[]; at: number } = { tags: [], at: 0 };
    try {
      const kept = JSON.parse(localStorage.getItem(RUNG) ?? 'null') as typeof rung | null;
      if (kept && Array.isArray(kept.tags) && typeof kept.at === 'number') rung = kept;
    } catch {}
    if (rung.tags.includes(tag)) return;
    const now = Date.now();
    const loud = now - rung.at >= QUIET;
    localStorage.setItem(RUNG, JSON.stringify({ tags: [...rung.tags, tag].slice(-50), at: loud ? now : rung.at }));
    if (loud) playTone(s.tone, s.volume);
  };
  if (typeof navigator !== 'undefined' && navigator.locks) void navigator.locks.request(RUNG, once);
  else once();
}
