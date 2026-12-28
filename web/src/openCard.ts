import { useEffect } from 'react';
import type { Card, FileInfo } from '../../shared/types.ts';
import { useNotices } from './api.ts';
import { cardKey } from './BoardCards.tsx';
import { readNotices } from './Notices.tsx';
import { filesIn, hasFiles, upload } from './uploads.ts';
import { toast } from './ui.tsx';

/** Files can be dropped on a card on the board or anywhere on the open one. The body takes its own. */
export function useFileDrop(cards: Card[], openId: number | undefined, attach: (file: File) => Promise<FileInfo | null>) {
  useEffect(() => {
    let target: Element | null = null;
    const mark = (next: Element | null) => {
      if (next === target) return;
      target?.removeAttribute('data-drop');
      next?.setAttribute('data-drop', '');
      target = next;
    };
    const targetOf = ({ target }: DragEvent) =>
      target instanceof Element && !document.querySelector('dialog[open]') ? target.closest('.card-panel, li.card[id]') : null;
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // without this the browser would leave the page and open the file
      mark(targetOf(e));
      e.dataTransfer!.dropEffect = target ? 'copy' : 'none';
    };
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) mark(null);
    };
    const onDrop = async (e: DragEvent) => {
      const place = targetOf(e);
      mark(null);
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault();
      if (!place) return;
      const files = filesIn(e.dataTransfer!);
      const card = cards.find((c) => cardKey(c.id) === place.id);
      let count = 0;
      for (const file of files) if (await (card ? upload(card.id, file) : attach(file))) count++;
      if (card && count && card.id !== openId) toast(`#${card.number} 카드에 파일 ${count}개를 첨부했습니다.`);
    };
    addEventListener('dragover', onOver);
    addEventListener('dragleave', onLeave);
    addEventListener('drop', onDrop);
    return () => {
      mark(null);
      removeEventListener('dragover', onOver);
      removeEventListener('dragleave', onLeave);
      removeEventListener('drop', onDrop);
    };
  });
}

/** Opening a card is reading what was said about it. */
export function useNewsRead(cardId: number | undefined) {
  const hasNews = !!useNotices().data?.some((n) => !n.isRead && n.cardId === cardId);
  useEffect(() => {
    if (hasNews) void readNotices({ cardId });
  }, [hasNews, cardId]);
}

/** Closes the right side with Esc. */
export function useEscape(isOpen: boolean, close: () => void) {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement;
      // The first Esc leaves a field, which saves it. The next one closes the card.
      if (target.matches('input, textarea, select') || target.isContentEditable) target.blur();
      else close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
}
