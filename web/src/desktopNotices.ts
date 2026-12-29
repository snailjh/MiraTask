import { useSyncExternalStore } from 'react';

// Notices of the browser, by the clock of the computer: for a mention, a card given, or a message, while Mira Task is
// open but not in front, in another tab or behind another window. They are chosen on each computer, as the browser
// asks there whether the page may show them, and are off until chosen.

const KEY = 'mira.desktopNotices';
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/** Only over HTTPS: elsewhere the browser says no without asking. */
export const canNotify = typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;
/** Whether the page shows notices of the browser: chosen here, and allowed by the browser. */
const isOn = () => canNotify && localStorage.getItem(KEY) === 'on' && Notification.permission === 'granted';
/** 'denied' when the browser was told not to let this page show them, which only its own settings undo. */
const stateNow = (): 'on' | 'off' | 'denied' => (!canNotify ? 'off' : Notification.permission === 'denied' ? 'denied' : isOn() ? 'on' : 'off');

export const useDesktopNotices = () => useSyncExternalStore(subscribe, stateNow);

/** Turns them on, asking the browser first if it has not been asked; or off. */
export async function setDesktopNotices(on: boolean) {
  if (!canNotify) return;
  if (on && Notification.permission === 'default') await Notification.requestPermission();
  localStorage.setItem(KEY, on && Notification.permission === 'granted' ? 'on' : 'off');
  changed();
}

/**
 * Shows a notice of the browser, if they are on and the page is not in front. `tag` names what it is about: other
 * tabs of the page show the same one, and the browser keeps only one of them.
 */
export function notifyDesktop({ title, body, tag, onClick }: { title: string; body?: string; tag: string; onClick?: () => void }) {
  if (!isOn() || (document.visibilityState === 'visible' && document.hasFocus())) return;
  const notice = new Notification(title, { body, tag, icon: '/favicon.png' });
  notice.onclick = () => {
    window.focus();
    onClick?.();
    notice.close();
  };
}
