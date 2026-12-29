import { t as tr } from './i18n.ts';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { linkTo } from './router.ts';
import { DirectChatButton } from './DirectChat.tsx';
import { useChat } from './chatLaunch.ts';
import { MiraPeek } from './MiraPeek.tsx';

/** What the right side can show, besides a card. */
export interface StripPage {
  name: string;
  Icon: LucideIcon;
  path: string;
  isOpen: boolean;
}

/**
 * The buttons on the strip between the board and the right side. Their place says whose they are:
 * - the board's, the same for everyone who sees it: bookmarks in the board, at the top, and the trash at the bottom
 * - the reader's own, other for each person: on neither side, below those
 * - the open card's, or else what is done to the right side: bookmarks in the right side, in the middle
 * `onOpen` runs when one that leads to a page is pressed, also when it is open already.
 */
/** `cardTools` are buttons that do something to the open card, below the pages about it. */
export function Strip({ board, boardPages, ownPages, cardPages, cardTools, right, trash, onOpen }: { board: ReactNode; boardPages: StripPage[]; ownPages: StripPage[]; cardPages: StripPage[]; cardTools?: ReactNode; right?: ReactNode; trash: ReactNode; onOpen: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const notification = useChat()?.notification ?? 0;
  const lastNotification = useRef(notification);
  useEffect(() => {
    const fresh = notification !== lastNotification.current;
    lastNotification.current = notification;
    if (!fresh || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const icons = strip.current;
    if (!icons) return;
    // The solid divider is a sibling of the icon layer. Move both, including its resize edges.
    const parts = [icons, ...icons.parentElement!.querySelectorAll<HTMLElement>(':scope > .splitter, :scope > .split-line')];
    const animations = parts.map((part) => part.animate(
      [0, -3, 3, -3, 3, -2, 2, 0].map((x, i) => ({
        transform: `translateX(${x}px)`,
        ...(part === icons && { zIndex: 6 }),
        ...(part.matches('.splitter') && {
          borderColor: [1, 3, 5].includes(i) ? 'var(--accent)' : 'var(--line)',
          boxShadow: [1, 3, 5].includes(i) ? 'inset 0 0 0 2px var(--accent)' : 'none',
        }),
      })),
      { duration: 1050, easing: 'ease-out' },
    ));
    return () => animations.forEach((animation) => animation.cancel());
  }, [notification]);
  const tab = ({ name, Icon, path, isOpen }: StripPage) => (
    <a key={name} className="strip-tab" {...linkTo(path, onOpen)} aria-label={name} data-tip={name} aria-current={isOpen ? 'page' : undefined}>
      <Icon size={18} />
    </a>
  );
  return (
    <div ref={strip} className="strip">
      <div className="strip-board">
        <DirectChatButton />
        {board}
        {boardPages.map(tab)}
        <nav className="strip-own" aria-label={tr("나에게 맞춘 화면")}>{ownPages.map(tab)}</nav>
      </div>
      {cardPages.length > 0 && (
        <nav className="strip-pages" aria-label={tr("카드 화면")}>
          {cardPages.map(tab)}
          {cardTools}
        </nav>
      )}
      {right && <div className="strip-pages">{right}</div>}
      <div className="strip-trash"><MiraPeek />{trash}</div>
    </div>
  );
}
