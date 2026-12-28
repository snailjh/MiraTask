import { useSyncExternalStore } from 'react';

// A tab left open while a new version is put on the server goes on with the old page. Its parts that load only when
// needed, such as diagrams and the PDF of a card, are gone from the server then, and what the server answers may have
// changed. So the page looks for a new version whenever it connects to the server again, which it does after the
// server was restarted and when the tab is shown again, and then asks to be reloaded.

/** The main script of this page, which every version names differently. None while developing. */
const own = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? null;
let isNew = false;
const listeners = new Set<() => void>();

export function markNewVersion() {
  if (isNew) return;
  isNew = true;
  for (const f of listeners) f();
}

let later: ReturnType<typeof setTimeout> | undefined;
/**
 * Asks the server for its page, and compares the main script it names with this one. A version just put in place by
 * the Update button is no news while it is watched, as it may go back: it is asked again until it holds, and the update
 * screen says the same at the same time.
 */
export async function checkVersion(): Promise<void> {
  if (!own || isNew) return;
  clearTimeout(later);
  const health = await fetch('/api/health', { cache: 'no-store' }).then((r) => (r.ok ? r.json() as Promise<{ settling?: boolean }> : null)).catch(() => null);
  if (health?.settling) {
    later = setTimeout(() => void checkVersion(), 3000);
    return;
  }
  const page = await fetch('/', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
  const now = page.match(/\/assets\/index-[^"']+\.js/)?.[0];
  if (now && now !== own) markNewVersion();
}

// A part this page loads only when needed could not be found: it belonged to an older version, which is said by the same
// rule, once a version just put in place holds. Where it went back meanwhile, the part is there again and nothing is new.
addEventListener('vite:preloadError', () => void checkVersion());

/** Whether the server has a newer version than this page. */
export const useNewVersion = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => isNew,
  );

/** What an error says when a part of an older version could not be loaded. */
export const isOldPart = (error: unknown) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically imported|Unable to preload/i.test(String((error as Error)?.message ?? error));
