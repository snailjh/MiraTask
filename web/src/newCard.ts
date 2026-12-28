import { t as translate } from './i18n.ts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { countChecks } from '../../shared/richText.ts';
import type { BoardDetail, Card, CardDetail, User } from '../../shared/types.ts';
import { api, queryClient, refreshAfterChange, useSaveCard, type CardPatch } from './api.ts';
import { today } from './format.ts';
import { cardPath, navigate } from './router.ts';
import { toast } from './ui.tsx';

/** A card being written. It reaches the server as soon as it has a title. */
interface Session {
  key: number;
  fields: Required<Omit<CardPatch, 'dueFrom' | 'collab'>>;
  typedTitle: string | null;
  /** Whether someone chose the start. If not, the server takes the day the card is made, until the work begins. */
  isStartChosen: boolean;
  /** Set once saving starts. Later edits wait for it and then update the saved card. */
  saved: Promise<{ id: number; number: number }> | null;
  id: number | null;
  number: number | null;
  closed: boolean;
  /**
   * Who the card is for, when that is someone else. Until it is closed the card is the writer's, as only who has a card
   * may write it; then it is given.
   */
  givenTo?: number | null;
}

let nextKey = 1;

const toCard = ({ fields: { description, ...fields }, ...s }: Session, createdBy: number): Card => {
  const checks = countChecks(description);
  return { ...fields, dueFrom: null, doneDate: null, aiLabelIds: [], createdBy, id: s.id ?? 0, number: s.number ?? 0, checkDone: checks.done, checkTotal: checks.total, commentCount: 0, fileCount: 0, updatedAt: new Date().toISOString(), process: null, after: [] };
};

/** `cardNumber` is that of the open card. A new card is first of who writes it. */
export function useNewCard(boardId: number, cardNumber: number | null, me: User) {
  const [session, setSession] = useState<Session | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const saveCard = useSaveCard();
  const current = useRef(session);
  useEffect(() => {
    current.current = session;
  });

  const create = useMutation({
    mutationFn: (s: Session) => {
      if (!s.closed && s.fields.assigneeId !== me.id) s.givenTo = s.fields.assigneeId;
      const assigneeId = s.closed ? s.fields.assigneeId : me.id;
      return api<{ id: number; number: number }>('POST', `/boards/${boardId}/cards`, { ...s.fields, assigneeId, startDate: s.isStartChosen ? s.fields.startDate : undefined });
    },
    onSuccess: ({ id, number }, s) => {
      s.id = id;
      s.number = number;
      void queryClient.cancelQueries({ queryKey: ['board', boardId] });
      queryClient.setQueryData<BoardDetail>(
        ['board', boardId],
        (old) => old && { ...old, cards: [...old.cards.filter((c) => c.id !== id), toCard(s, me.id)] },
      );
      queryClient.setQueryData<CardDetail>(['card', id], {
        id,
        description: s.fields.description,
        createdAt: new Date().toISOString(),
        comments: [],
        files: [],
      });
      if (s.closed) return;
      // In one step, so the panel stays in place and typing goes on undisturbed.
      flushSync(() => {
        redraw();
        navigate(cardPath(boardId, number), { keepFocus: true });
      });
    },
    onError: (e, s) => {
      toast(e.message);
      // Brings the card back if it was already closed, so that nothing written is lost.
      s.saved = null;
      s.closed = false;
      setSession((now) => (now && (now.fields.title || now.fields.description) ? now : s));
    },
    onSettled: () => void refreshAfterChange(),
  });

  function save(s: Session, patch: CardPatch): Promise<unknown> {
    Object.assign(s.fields, patch);
    if (patch.startDate !== undefined) s.isStartChosen = true;
    redraw();
    if (s.saved) {
      const { assigneeId, ...rest } = patch;
      if (assigneeId !== undefined) s.givenTo = assigneeId === me.id ? undefined : assigneeId;
      const isGiven = s.closed && s.givenTo !== undefined;
      if (!isGiven && !Object.keys(rest).length) return Promise.resolve();
      const sent = isGiven ? { ...rest, assigneeId: s.givenTo } : rest;
      if (isGiven) s.givenTo = undefined;
      return s.saved.then(({ id }) => saveCard(id, sent));
    }
    if (s.closed && !s.fields.title && s.fields.description) s.fields.title = translate("제목 없음");
    if (!s.fields.title) return Promise.resolve();
    s.saved = create.mutateAsync(s);
    return s.saved;
  }

  function close(s = current.current) {
    if (!s || s.closed) return;
    s.closed = true;
    save(s, {}).catch(() => {}); // the error is already shown as a toast
    redraw();
  }

  function start(columnId: number) {
    close();
    setSession({
      key: nextKey++,
      fields: { columnId, title: '', description: null, priority: 'medium', dueDate: null, startDate: today(), assigneeId: me.id, labelIds: [], parentId: null },
      typedTitle: null,
      isStartChosen: false,
      saved: null,
      id: null,
      number: null,
      closed: false,
    });
    navigate(`/b/${boardId}`);
  }

  // Opening another card finishes this one.
  useEffect(() => {
    if (cardNumber !== null && cardNumber !== current.current?.number) close();
  }, [cardNumber]);

  useEffect(() => {
    const finish = () => close();
    addEventListener('beforeunload', finish);
    return () => {
      removeEventListener('beforeunload', finish);
      finish();
    };
  }, []);

  const active = session && !session.closed ? session : null;
  return {
    /** The session, until it is closed. Its `id` is null until the server has saved it. */
    active,
    /** The unsaved card, for display. */
    draft: active && active.id === null && cardNumber === null ? toCard(active, me.id) : null,
    start,
    close: () => close(),
    save: (patch: CardPatch) => save(active!, patch),
    /** Saves the card now, for something that needs a saved one. `title` is used when it has none yet. */
    ensureSaved: async (title: string): Promise<number> => {
      const s = active!;
      if (!s.saved) void save(s, { title: s.typedTitle?.trim() || s.fields.title || title }).catch(() => {});
      return (await s.saved!).id;
    },
    typeTitle: (title: string | null) => {
      if (active) active.typedTitle = title;
      redraw();
    },
  };
}
