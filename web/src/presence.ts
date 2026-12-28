import { useSyncExternalStore } from 'react';

let online: Set<number> | null = null;
const listeners = new Set<() => void>();
export function setPresence(ids: number[] | null) {
  online = ids === null ? null : new Set(ids);
  listeners.forEach((notify) => notify());
}
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
};
export function useOnline(id: number) {
  return useSyncExternalStore(subscribe, () => online === null ? null : online.has(id));
}
