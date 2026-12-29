import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import type { RichNode } from '../../shared/richText.ts';
import type { User } from '../../shared/types.ts';
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { api, onCollab } from './api.ts';
import { CLOSE_UNDO } from './livenote/ai.ts';
import { initialsOf } from './ui.tsx';
import { randomId } from './randomId.ts';

/**
 * Ends a step of undo where the editor's own history would, as after an answer of the AI: on a page written by many,
 * undo otherwise takes together all one wrote within half a second, so the answer would go back with what came next.
 */
export const UndoSteps = Extension.create({
  name: 'undoSteps',
  addProseMirrorPlugins: () => [
    new Plugin({
      filterTransaction(tr, state) {
        if (tr.getMeta(CLOSE_UNDO)) yUndoPluginKey.getState(state)?.undoManager.stopCapturing();
        return true;
      },
    }),
  ],
});

/**
 * Someone else's cursor on a page: a line in their color, with their picture above it, as they look elsewhere in
 * Mira, so that people are told apart by who they are and not by a color alone.
 */
export function caretOf(person: { id?: number; name?: string; color: string }, users: User[]): HTMLElement {
  const user = users.find((u) => u.id === person.id);
  const name = user?.name ?? person.name ?? '';
  const caret = document.createElement('span');
  caret.className = 'collaboration-carets__caret';
  caret.style.borderColor = person.color;
  const face = document.createElement('span');
  face.className = 'avatar caret-person';
  face.dataset.name = name; // shown beside it when pointed at, at once
  face.setAttribute('aria-label', name);
  face.style.setProperty('--hue', String(((person.id ?? 0) * 137) % 360));
  face.style.setProperty('--ring', person.color);
  face.textContent = initialsOf(name);
  if (user?.image) {
    const picture = document.createElement('img');
    picture.src = `/api/images/${user.image}`;
    picture.alt = '';
    picture.draggable = false;
    picture.onerror = () => (picture.hidden = true); // the initials stay below
    face.append(picture);
  }
  caret.append(face);
  return caret;
}

/** What came from the others, which is not sent back. */
export const REMOTE = 'mira-remote';
/** Changes are gathered this long before they go, so typing sends a few requests, not one a letter. */
const SEND_DELAY = 60;
const PRESENCE_DELAY = 120;
/** How often what the server has is checked against what is on screen, in case an event was missed. */
const RESYNC = 20_000;
const RETRY = 2_000;

const base64Of = (bytes: Uint8Array) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
/** Whether a change has anything in it, rather than saying that nothing is missing. */
const hasContent = (update: Uint8Array) => {
  const { structs, ds } = Y.decodeUpdate(update);
  return structs.length > 0 || ds.clients.size > 0;
};

/** The color of someone's cursor, as that of their picture: as #rrggbb, the only way the cursors take one. */
export function colorOf(userId: number) {
  const h = (userId * 137) % 360, sat = 0.7, light = 0.45;
  const a = sat * Math.min(light, 1 - light);
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

/** Someone on the page, as the others see them. */
export type Present = { id: number; name: string; color: string };

/**
 * A page written by many at once, as one open page has it: the Yjs document the editor is bound to, who is on the
 * page, and whether it is the first to open it and puts its body in.
 */
export class SharedPage {
  readonly doc = new Y.Doc();
  readonly awareness = new Awareness(this.doc);
  /** Which open page this is, so that its own changes are not taken again. */
  readonly client = randomId();
  /** Nobody had opened it so: this page puts the body in, and sends nothing before that is done. */
  seeding: boolean;
  /** Whether what is typed has reached the server. */
  isBehind = false;
  /** Which shared state this is, since the body was put in, which the body saved from here names. */
  session: string | null;
  private queue: Uint8Array[] = [];
  private changed = new Set<number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private presenceTimer: ReturnType<typeof setTimeout> | undefined;
  private resyncTimer: ReturnType<typeof setInterval> | undefined;
  private known = new Set<number>();
  private listeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private closed = false;

  readonly cardId: number;
  readonly me: User;
  readonly canWrite: boolean;
  /** Told when the page has to be opened again: its body was written another way, or someone else put it in first. */
  private restart: () => void;

  constructor(cardId: number, state: string | null, session: string | null, me: User, canWrite: boolean, restart: () => void) {
    this.cardId = cardId;
    this.session = session;
    this.me = me;
    this.canWrite = canWrite;
    this.restart = restart;
    this.seeding = state === null;
    if (state) Y.applyUpdate(this.doc, bytesOf(state), REMOTE);
    this.awareness.setLocalStateField('user', { id: me.id, name: me.name, color: colorOf(me.id) } satisfies Present);
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE || this.seeding || !this.canWrite) return;
      this.queue.push(update);
      this.schedule(SEND_DELAY);
    };
    this.doc.on('update', onUpdate);
    const onPresence = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      this.tell();
      if (origin === REMOTE) return;
      for (const id of [...added, ...updated, ...removed]) this.changed.add(id);
      clearTimeout(this.presenceTimer);
      this.presenceTimer = setTimeout(() => this.sendPresence(), PRESENCE_DELAY);
    };
    this.awareness.on('update', onPresence);
    this.stops.push(
      () => this.doc.off('update', onUpdate),
      () => this.awareness.off('update', onPresence),
      onCollab((e) => {
        if (e.cardId !== cardId) return;
        if (e.type === 'collab-reset') return this.restart();
        if (e.client === this.client) return;
        if (e.type === 'collab') {
          if (!this.seeding) Y.applyUpdate(this.doc, bytesOf(e.update), REMOTE);
          return;
        }
        applyAwarenessUpdate(this.awareness, bytesOf(e.state), REMOTE);
        // Who has just come in learns at once who is here already.
        const ids = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID && !this.known.has(id));
        if (ids.length) {
          ids.forEach((id) => this.known.add(id));
          this.changed.add(this.doc.clientID);
          this.sendPresence();
        }
      }),
    );
    const onVisible = () => document.visibilityState === 'visible' && void this.resync();
    document.addEventListener('visibilitychange', onVisible);
    addEventListener('online', onVisible);
    this.stops.push(() => document.removeEventListener('visibilitychange', onVisible), () => removeEventListener('online', onVisible));
    // A page closed or reloaded is not left by React: what was typed just before goes now, and the request outlives
    // the page, or the change would be lost to the shared page while the saved body has it.
    const onLeave = () => void this.send();
    addEventListener('pagehide', onLeave);
    this.stops.push(() => removeEventListener('pagehide', onLeave));
    this.resyncTimer = setInterval(() => void this.resync(), RESYNC);
    this.changed.add(this.doc.clientID);
    this.sendPresence();
  }

  /** Who else is on the page, once each. */
  people(): Present[] {
    const seen = new Map<number, Present>();
    for (const [id, state] of this.awareness.getStates()) {
      const user = state.user as Present | undefined;
      if (id !== this.doc.clientID && user && user.id !== this.me.id) seen.set(user.id, user);
    }
    return [...seen.values()];
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private tell() {
    this.listeners.forEach((l) => l());
  }

  /**
   * Puts the body in, once the editor has written it into the document. Whoever was first wins: if it was someone
   * else, the page opens again on what they put in.
   */
  async seed() {
    const { seeded, session } = await api<{ seeded: boolean; session: string }>('POST', `/cards/${this.cardId}/collab/seed`, { update: base64Of(Y.encodeStateAsUpdate(this.doc)) });
    if (this.closed) return;
    if (!seeded) return this.restart();
    this.session = session;
    this.seeding = false;
    this.tell();
  }

  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.send(), delay);
  }

  /** Sends what was typed. What does not go is kept and tried again; the server has it once, as Yjs takes a change twice the same. */
  async send() {
    clearTimeout(this.timer);
    if (!this.queue.length || this.closed) return;
    const batch = this.queue;
    this.queue = [];
    try {
      await api('POST', `/cards/${this.cardId}/collab`, { update: base64Of(Y.mergeUpdates(batch)), client: this.client });
      if (this.isBehind) (this.isBehind = false), this.tell();
    } catch (e) {
      if ((e as { status?: number }).status === 409) return this.restart();
      this.queue = [...batch, ...this.queue];
      if (!this.isBehind) (this.isBehind = true), this.tell();
      if (!this.closed) this.schedule(RETRY);
    }
  }

  private async sendPresence() {
    if (this.closed && !this.changed.has(this.doc.clientID)) return;
    const ids = [...this.changed];
    this.changed.clear();
    if (!ids.length) return;
    try {
      await api('POST', `/cards/${this.cardId}/collab/presence`, { state: base64Of(encodeAwarenessUpdate(this.awareness, ids)), client: this.client });
    } catch {
      // Who is where is said again soon enough.
    }
  }

  /** Takes what the server has and this page has not, and sends what it lacks, for any event that went missing. */
  async resync() {
    if (this.seeding || this.closed) return;
    try {
      const { state, session } = await api<{ state: string | null; session: string | null }>('GET', `/cards/${this.cardId}/collab`);
      if (this.closed) return;
      if (state === null || session !== this.session) return this.restart();
      const server = bytesOf(state);
      Y.applyUpdate(this.doc, server, REMOTE);
      const missing = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVectorFromUpdate(server));
      if (this.canWrite && hasContent(missing)) {
        this.queue.push(missing);
        await this.send();
      }
    } catch {
      // Tried again at the next turn.
    }
  }

  /** Leaving the page: what is still to go goes, and the others see that this one left. */
  close() {
    void this.send();
    this.closed = true;
    clearTimeout(this.presenceTimer);
    clearInterval(this.resyncTimer);
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'leave');
    void this.sendPresence();
    this.stops.forEach((stop) => stop());
    this.awareness.destroy();
    this.doc.destroy();
  }
}

/**
 * Opens a page of a board of documents to write it with the others: null while it loads, or when nobody has opened
 * it so and this user only reads it, which shows the body as saved till someone does.
 */
export function useSharedPage(cardId: number, me: User, canWrite: boolean): { page: SharedPage | null; isSolo: boolean; key: number } {
  const [key, setKey] = useState(0);
  const [state, setState] = useState<{ page: SharedPage | null; isSolo: boolean }>({ page: null, isSolo: false });
  const latest = useRef({ me, canWrite });
  latest.current = { me, canWrite };
  useEffect(() => {
    let page: SharedPage | null = null;
    let isGone = false;
    const again = () => !isGone && setKey((k) => k + 1);
    void (async () => {
      const { state: saved, session } = await api<{ state: string | null; session: string | null }>('GET', `/cards/${cardId}/collab`);
      if (isGone) return;
      if (saved === null && !latest.current.canWrite) {
        setState({ page: null, isSolo: true });
        // Once someone writing opens it, this one follows along.
        const stop = onCollab((e) => e.cardId === cardId && e.type === 'collab' && (stop(), again()));
        return;
      }
      page = new SharedPage(cardId, saved, session, latest.current.me, latest.current.canWrite, again);
      setState({ page, isSolo: false });
    })().catch(() => !isGone && setState({ page: null, isSolo: true }));
    return () => {
      isGone = true;
      page?.close();
      setState({ page: null, isSolo: false });
    };
  }, [cardId, key, canWrite]);
  return { ...state, key };
}

/** Who else is on the page, kept up to date. */
export function usePeople(page: SharedPage | null): Present[] {
  const people = useRef<Present[]>([]);
  return useSyncExternalStore(
    (listen) => page?.subscribe(listen) ?? (() => {}),
    () => {
      const now = page?.people() ?? [];
      if (JSON.stringify(now) !== JSON.stringify(people.current)) people.current = now;
      return people.current;
    },
  );
}

/** The body to put in when this page is the first to open it: as the server has it now, not as the screen had it. */
export const savedBody = async (cardId: number) => (await api<{ description: RichNode | null }>('GET', `/cards/${cardId}`)).description;
