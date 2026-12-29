import { t as tr } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { type Announcements, closestCorners, type CollisionDetection, DndContext, type DragEndEvent, type DragOverEvent, DragOverlay, KeyboardSensor, MouseSensor, pointerWithin, TouchSensor, useSensor, useSensors } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { Archive, ClipboardList, Ellipsis, FileText, Plus, Send, Sparkles, WandSparkles, Workflow } from 'lucide-react';
import { type CSSProperties, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { placeNextTo } from '../../shared/order.ts';
import { localDay } from '../../shared/dates.ts';
import { addDays } from '../../shared/weekly.ts';
import { formatDay, waitText } from './format.ts';
import { CloseBoardDialog, ResultPageDialog } from './CloseBoard.tsx';
import { NO_RIGHTS, refusal, rightsOf } from '../../shared/ownership.ts';
import { isAdmin, isSuper, type Board, type BoardDetail, type Card, type User } from '../../shared/types.ts';
import { ApiError, goToOwnBoard, queryClient, useAction, useBoard, useBoards, useSaveCard, useUsers } from './api.ts';
import { wasTutorialBoard } from './Tutorial.tsx';
import { ADD_CARD, CardFace, cardKey, SubtaskCount, TRASH } from './BoardCards.tsx';
import { BoardMenu, ColumnView, Trash, TrashDialog } from './BoardColumn.tsx';
import { CardPanel } from './CardPanel.tsx';
import { DocsView } from './DocsView.tsx';
import { GuideView } from './GuideView.tsx';
import { BoardMoveDialog, MembersDialog, TrashBinDialog, WebhooksDialog } from './lazyParts.tsx';
import { SubtaskRows, subtaskOf } from './Subtasks.tsx';
import { CARD_PAGES, CardPageView } from './CardPages.tsx';
import { canEnter, isWaiting, unfinishedBefore } from './format.ts';
import { givenOn, GivenView } from './GivenView.tsx';
import { REPORT, WeeklyReport } from './WeeklyReport.tsx';
import { useNewCard } from './newCard.ts';
import { useEscape, useFileDrop, useNewsRead } from './openCard.ts';
import { Overview } from './Overview.tsx';
import { GIVEN } from './overviewFacts.ts';
import { ProcessPanel } from './ProcessPanel.tsx';
import { type CardPage, cardPath, navigate, SAME_PAGE, type Side } from './router.ts';
import { Splitter, usePushed } from './Splitter.tsx';
import { Strip, type StripPage } from './Strip.tsx';
import { tidyBody } from './tidy.ts';
import { Menu, toast } from './ui.tsx';
import { Guard } from './Guard.tsx';
import { upload } from './uploads.ts';

/** Card ids per column id, in display order. */
type Lists = Record<number, number[]>;

/** How long a done card stays in sight in its column. Older ones wait behind a button, so that a board used for a
 * year opens and follows changes as quickly as a new one. */
const DONE_SHOWN_DAYS = 14;
/** A card done before `cutoff`. One done before the day was kept counts from when it last changed. */
const isPastDone = (card: Card, cutoff: string) => (card.doneDate ?? card.updatedAt.slice(0, 10)) < cutoff;

// Subtasks show under their card unless it was folded: what is remembered is the folded cards.
const FOLDED = 'mira.folded';
function useFolded() {
  const [ids, setIds] = useState<number[]>(() => {
    localStorage.removeItem('mira.expanded'); // from when subtasks were folded at first
    return JSON.parse(localStorage.getItem(FOLDED) ?? '[]');
  });
  const toggle = (id: number) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    localStorage.setItem(FOLDED, JSON.stringify(next));
    setIds(next);
  };
  return [ids, toggle] as const;
}

/** How many icons an open card has on the strip at most, one for each of its parts. */
const CARD_PARTS = 4;

/** The card the pointer was last over, which it stays over while it crosses the gap to the next one. */
let lastCard: number | null = null;
let lastDragged: unknown = null;

// The pointer decides when it is over something; the keyboard has no pointer and uses distance.
const collision: CollisionDetection = (args) => {
  if (args.active.id !== lastDragged) [lastDragged, lastCard] = [args.active.id, null];
  const hits = pointerWithin(args);
  // Columns that are scrolled out of sight may lie under it.
  const trash = hits.filter((h) => h.id === TRASH);
  if (trash.length) return trash;
  const cards = hits.filter((h) => typeof h.id === 'number');
  if (cards.length) {
    lastCard = cards[0].id as number;
    return cards;
  }
  // Over the column alone the cards would all jump back to where they were. Between two cards it stays over the
  // last one, above them all it is over the first, below them all over the last.
  const point = args.pointerCoordinates;
  const isColumn = (id: unknown) => String(id).startsWith('column-');
  if (point && hits.some((h) => isColumn(h.id))) {
    const inColumn = args.droppableContainers
      .flatMap((c) => {
        const rect = args.droppableRects.get(c.id);
        return typeof c.id === 'number' && rect && rect.left <= point.x && point.x <= rect.right ? [{ id: c.id, rect }] : [];
      })
      .sort((x, y) => x.rect.top - y.rect.top);
    if (inColumn.length) {
      const id = point.y < inColumn[0].rect.top ? inColumn[0].id
        : point.y > inColumn.at(-1)!.rect.bottom ? inColumn.at(-1)!.id
        : (inColumn.find((c) => c.id === lastCard) ?? inColumn.find((c) => c.rect.top > point.y)!).id;
      return [{ id, data: { droppableContainer: args.droppableContainers.find((c) => c.id === id), value: 0 } }];
    }
  }
  return hits.length ? hits : closestCorners(args);
};

interface Open {
  /** The board of the open card, when that is another one. */
  fromId: number | null;
  cardNumber: number | null;
  /** What to show about the open card instead of the card itself. */
  cardPage: CardPage | null;
  side: Side | null;
}

export function BoardView({ boardId, me, ...open }: Open & { boardId: number; me: User }) {
  const query = useBoard(boardId);
  const users = useUsers().data ?? [];
  // Deleted, or the user is no longer in it: back to 내 작업, saying why. The 시작하기 board says so itself.
  const why = query.error instanceof ApiError && query.error.status === 404 ? query.error.message : null;
  useEffect(() => {
    if (why === null) return;
    if (!wasTutorialBoard(boardId)) toast(tr("{0} 내 작업으로 돌아왔습니다.", { 0: why }));
    goToOwnBoard();
  }, [why, boardId]);

  if (query.isPending || why !== null) return null;
  if (!query.data || query.error) {
    // Most likely for a moment: the server or the network.
    return (
      <div className="center-message">
        <h1>{tr("보드를 열 수 없습니다")}</h1>
        <p>{query.error?.message}</p>
        <div className="center-actions">
          <button className="button" onClick={() => void query.refetch()}>{tr("다시 시도")}</button>
          <button className="button" onClick={goToOwnBoard}>{tr("내 작업으로")}</button>
        </div>
      </div>
    );
  }
  if (query.data.board.kind === 'docs') return <DocsView data={query.data} users={users} me={me} cardNumber={open.cardNumber} cardPage={open.cardPage} side={open.side} />;
  return <LoadedBoard data={query.data} users={users} me={me} {...open} />;
}

function LoadedBoard({ data, users, fromId, cardNumber, cardPage, side, me }: Open & { data: BoardDetail; users: User[]; me: User }) {
  const summarizes = useAiEnabled('summaries');
  const chats = useAiEnabled('chat');
  const aiEnabled = summarizes || chats; // both live beside the board
  const writes = useAiEnabled('writing');
  const { board, columns, labels, cards } = data;
  const action = useAction();
  const removeBoard = useAction(() => {
    // The start page opens the board used last, which must not be this one.
    queryClient.setQueryData<Board[]>(['boards'], (old) => old?.filter((b) => b.id !== board.id));
    navigate('/', { replace: true });
  });
  const [drag, setDrag] = useState<{ id: number; lists: Lists } | null>(null);
  /** A subtask being dragged to another column, and the column it is over. Only its status changes: it stays with its card. */
  const [subDrag, setSubDrag] = useState<{ id: number; over: number | null } | null>(null);
  /** Where a card was just dropped. The new data arrives a moment later; until then the old one would show it back in its old place. */
  const [dropped, setDropped] = useState<{ lists: Lists; replaces: Card[] } | null>(null);
  /** The card in the trash, which is not shown on the board any more. It comes back when the question is answered with no. */
  const [trashed, setTrashed] = useState<Card | null>(null);
  const [isAsking, setAsking] = useState(false);
  const [isMembersOpen, setMembersOpen] = useState(false);
  const [isClosing, setClosing] = useState(false);
  const [isResulting, setResulting] = useState(false);
  const writesResult = useAiEnabled('writing');
  const reopen = useAction();
  const [isHooksOpen, setHooksOpen] = useState(false);
  const [isMovingOut, setMovingOut] = useState(false);
  const [isBinOpen, setBinOpen] = useState(false);
  const saveCard = useSaveCard();
  const boards = useBoards();
  const item = boards.data?.find((b) => b.id === board.id);
  // A guest has the number of another board, so it is none here.
  const newCard = useNewCard(board.id, fromId === null ? cardNumber : -1, me);
  const from = useBoard(fromId ?? 0);
  /** The board that the open card belongs to. */
  const home = useMemo(() => (fromId === null ? { ...data, cards: cards.filter((c) => !c.from) } : from.data), [fromId, data, from.data]);
  const openCard = home?.cards.find((c) => c.number === cardNumber);
  const cardsById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  /** The card on the board that is open, or that has the open subtask. A card that was given to someone else may be on neither. */
  const shownOpen = openCard && cardsById.get(openCard.id);
  const openId = shownOpen?.parentId ?? shownOpen?.id;
  const [folded, toggleFolded] = useFolded();

  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const subtasks = useMemo(() => {
    const byParent = new Map<number, Card[]>();
    for (const c of cards) if (c.parentId !== null && c.id !== trashed?.id) byParent.set(c.parentId, [...(byParent.get(c.parentId) ?? []), c]);
    return byParent;
  }, [cards, trashed]);
  /** The done columns whose older cards are shown too. */
  const [pastShown, setPastShown] = useState<number[]>([]);
  const cutoff = addDays(localDay(), -DONE_SHOWN_DAYS);
  /** The cards shown in each column, and per done column how many were done before the cutoff. The open one stays. */
  const [visible, past] = useMemo(() => {
    const visible: Lists = Object.fromEntries(columns.map((c) => [c.id, []]));
    const past: Record<number, number> = {};
    const done = new Set(columns.filter((c) => c.isDone).map((c) => c.id));
    for (const card of cards) {
      if (card.parentId !== null) continue;
      if (done.has(card.columnId) && card.id !== openId && isPastDone(card, cutoff)) {
        past[card.columnId] = (past[card.columnId] ?? 0) + 1;
        if (!pastShown.includes(card.columnId)) continue;
      }
      visible[card.columnId]?.push(card.id);
    }
    return [visible, past] as const;
  }, [cards, columns, openId, cutoff, pastShown]);

  const lists = drag?.lists ?? (dropped?.replaces === cards ? dropped.lists : visible);
  const columnsRef = useRef<HTMLDivElement>(null);
  const waiting = useMemo(() => new Set(cards.filter((c) => isWaiting(c, data)).map((c) => c.id)), [cards, columns]);
  /** What the user may do with a card here. A card from the own board of someone else has a board that is not in the list. */
  const rightsHere = (c: Card) => !data.canWork ? NO_RIGHTS : rightsOf(c, cards, me.id, !!c.from && !boards.data?.some((b) => b.id === c.from!.boardId), isSuper(me));
  // Who may delete a card that nobody has yet, its author, may drag it too: to the trash, not to a column.
  const movable = useMemo(() => new Set(cards.filter((c) => rightsHere(c).work || (c.assigneeId === null && rightsHere(c).remove)).map((c) => c.id)), [cards, me.id]);
  // Also while all of its steps are deleted.
  const isProcess = item?.isProcess ?? cards.some((c) => c.process && !c.from);
  const topCards = cards.filter((c) => c.parentId === null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  );

  const columnOf = (in_: Lists, id: string | number): number | undefined =>
    typeof id === 'string'
      ? Number(id.replace('column-', ''))
      : Number(Object.keys(in_).find((key) => in_[Number(key)].includes(id))) || undefined;

  const dragged = drag ? cardsById.get(drag.id) : subDrag && cardsById.get(subDrag.id);
  /** Whether the dragged card has to wait for an earlier step before it may go there. */
  const isBlocked = (columnId: number) => !!dragged && !canEnter(dragged, columnId, data);

  /** Moves the dragged card within `lists` to where it currently hovers. */
  function hover(current: Lists, e: DragOverEvent | DragEndEvent): Lists {
    if (!e.over) return current;
    const id = e.active.id as number;
    const overId = e.over.id;
    const from = columnOf(current, id);
    const to = columnOf(current, overId);
    if (!from || !to || overId === id || !current[to] || isBlocked(to)) return current;

    if (typeof overId === 'string') {
      if (from === to) return current;
      return { ...current, [from]: current[from].filter((x) => x !== id), [to]: [...current[to], id] };
    }
    if (from === to) {
      const movingDown = current[to].indexOf(id) < current[to].indexOf(overId);
      return { ...current, [to]: placeNextTo(current[to], id, movingDown ? { afterId: overId } : { beforeId: overId }) };
    }
    const rect = e.active.rect.current.translated;
    const below = rect && rect.top + rect.height / 2 > e.over.rect.top + e.over.rect.height / 2;
    return {
      ...current,
      [from]: current[from].filter((x) => x !== id),
      [to]: placeNextTo(current[to], id, below ? { afterId: overId } : { beforeId: overId }),
    };
  }

  function onDragOver(e: DragOverEvent) {
    if (subDrag) {
      const over = e.over ? columnOf(visible, e.over.id) || null : null;
      if (over !== subDrag.over) setSubDrag({ id: subDrag.id, over });
      return;
    }
    // Within one column dnd-kit shifts the cards itself; only column changes need new lists.
    if (!drag || !e.over || columnOf(drag.lists, drag.id) === columnOf(drag.lists, e.over.id)) return;
    setDrag({ id: drag.id, lists: hover(drag.lists, e) });
  }

  function onDragEnd(e: DragEndEvent) {
    if (subDrag) {
      const subtask = cardsById.get(subDrag.id);
      setSubDrag(null);
      if (subtask && e.over?.id === TRASH) {
        if (!rightsHere(subtask).remove) return toast(refusal('remove', subtask, false));
        setTrashed(subtask);
        setAsking(true);
        return;
      }
      const columnId = e.over ? columnOf(visible, e.over.id) : undefined;
      if (subtask && columnId && columnId !== subtask.columnId && !rightsHere(subtask).work) return toast(refusal('work', subtask, false));
      if (subtask && columnId) moveSubtask(subtask, columnId);
      return;
    }
    if (!drag) return;
    if (e.over?.id === TRASH) {
      setDrag(null);
      const card = cardsById.get(drag.id);
      if (card && !rightsHere(card).remove) return toast(refusal('remove', card, false));
      setTrashed(cardsById.get(drag.id) ?? null);
      setAsking(true);
      return;
    }
    const target = e.over && columnOf(drag.lists, e.over.id);
    if (dragged && !rightsHere(dragged).work) {
      setDrag(null);
      // Let go where it was, it was only picked up.
      if (target && target !== dragged.columnId) toast(refusal('work', dragged, false));
      return;
    }
    if (dragged && target && isBlocked(target)) {
      setDrag(null);
      toast(waitText(unfinishedBefore(dragged, data)));
      return;
    }
    const final = e.over ? hover(drag.lists, e) : visible;
    setDrag(null);
    const columnId = columnOf(final, drag.id);
    if (!columnId || final[columnId].join() === visible[columnId]?.join()) return;
    setDropped({ lists: final, replaces: cards });
    const at = final[columnId].indexOf(drag.id);
    move(drag.id, columnId, final[columnId][at - 1] ?? null, final[columnId][at + 1] ?? null);
  }

  /** A subtask to another column. Nothing else changes: subtasks are listed by their card. */
  function moveSubtask(subtask: Card, columnId: number) {
    if (columnId === subtask.columnId) return;
    if (!canEnter(subtask, columnId, data)) return toast(waitText(unfinishedBefore(subtask, data)));
    const key = ['board', board.id];
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<BoardDetail>(key, (old) => old && { ...old, cards: old.cards.map((c) => (c.id === subtask.id ? { ...c, columnId } : c)) });
    action.mutate({ method: 'POST', path: `/cards/${subtask.id}/move`, body: { columnId } });
  }

  function move(id: number, columnId: number, afterId: number | null, beforeId: number | null) {
    const key = ['board', board.id];
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<BoardDetail>(key, (old) => {
      if (!old) return old;
      const byId = new Map(old.cards.map((c) => [c.id, c]));
      const inColumn = old.cards.filter((c) => c.columnId === columnId && c.parentId === null).map((c) => c.id);
      // Into a done column it is done today, and so stays in sight there until the new data comes.
      const isDone = columns.some((c) => c.id === columnId && c.isDone);
      const moved = placeNextTo(inColumn, id, { afterId, beforeId }).map((x) => x === id && byId.get(x)!.columnId !== columnId ? { ...byId.get(x)!, columnId, doneDate: isDone ? localDay() : null } : { ...byId.get(x)!, columnId });
      const rest = old.cards.filter((c) => c.parentId !== null || (c.columnId !== columnId && c.id !== id));
      return { ...old, cards: [...rest, ...moved] };
    });
    action.mutate({ method: 'POST', path: `/cards/${id}/move`, body: { columnId, afterId, beforeId } });
  }

  const { draft } = newCard;
  const shownCard = openCard ?? draft;
  // Also true right after the first save, so the panel is not rebuilt under the person typing.
  const isWriting = !!newCard.active && (!!draft || newCard.active.id === openCard?.id);

  const [pushed, setPushed] = usePushed('mira.pushed');
  const showRight = () => setPushed((side) => (side === 'right' ? null : side));
  // What is opened on the right has to be seen. In the same go, so that what it focuses can have the focus.
  const opened = [cardNumber, fromId, cardPage, side, newCard.active?.key].join();
  const [lastOpened, setLastOpened] = useState('');
  if (opened !== lastOpened) {
    setLastOpened(opened);
    if (cardNumber !== null || side || newCard.active) showRight();
  }

  // Fields save on blur, so leave the current one before the panel changes.
  const leaveField = () => (document.activeElement as HTMLElement | null)?.blur();
  const startCard = (columnId: number) => {
    leaveField();
    newCard.start(columnId);
  };
  // A card that was opened from that list leads back to it.
  const wasGiven = useRef(false);
  useEffect(() => {
    if (cardNumber === null) wasGiven.current = side === 'given'; // not while a card is still being loaded
  });
  const closeCard = () => {
    leaveField();
    newCard.close();
    navigate(`/b/${board.id}${wasGiven.current && givenOn(data, me).some((c) => c.id === openCard?.id) ? '/given' : ''}`);
    if (shownCard) {
      const back = openId ? cardKey(openId) : ADD_CARD;
      document.getElementById(back)?.focus({ preventScroll: true });
    }
  };

  // A new card has no address yet, so a link to the board would not close it.
  useEffect(() => {
    const onSame = () => {
      if (draft) closeCard();
      if (cardNumber !== null) showRight();
    };
    addEventListener(SAME_PAGE, onSame);
    return () => removeEventListener(SAME_PAGE, onSame);
  });

  /** Uploads a file to the open card, which is saved first if it is new. */
  const attach = async (file: File) => {
    const id = draft ? await newCard.ensureSaved(file.name.replace(/\.[^.]+$/, '') || file.name).catch(() => null) : shownCard!.id;
    return id === null ? null : upload(id, file);
  };

  useFileDrop(cards, shownCard?.id, attach);
  useNewsRead(openCard?.id);

  const openPath = openCard && cardPath(board.id, openCard.number, fromId ?? board.id);
  const shownPage = draft || !openPath ? null : cardPage;
  const closePage = () => navigate(openPath!);
  // Where the strip stands is the user's to choose, whatever page is open.
  const place = pushed;
  const push = setPushed;
  useEscape((!!shownCard || !!side) && !drag, shownPage ? closePage : closeCard);

  const boardPages: StripPage[] = [];
  if (isProcess || side === 'process') boardPages.push({ name: tr("프로세스"), Icon: Workflow, path: `/b/${board.id}/process`, isOpen: !shownCard && side === 'process' });
  boardPages.push({ name: tr(REPORT), Icon: ClipboardList, path: `/b/${board.id}/report`, isOpen: !shownCard && side === 'report' });
  const ownPages: StripPage[] = [
    ...(aiEnabled ? [{ name: tr("AI 요약"), Icon: Sparkles, path: `/b/${board.id}`, isOpen: !shownCard && !side }] : []),
    { name: tr(GIVEN), Icon: Send, path: `/b/${board.id}/given`, isOpen: !shownCard && side === 'given' },
  ];
  const cardPages: StripPage[] = [];
  if (openPath && !draft) {
    for (const { id, name, Icon } of CARD_PAGES) {
      const isOpen = id === shownPage;
      // Pressed again, it leads back to the card.
      cardPages.push({ name, Icon, path: isOpen ? openPath : `${openPath}/${id}`, isOpen });
    }
  }

  const shown = (p: StripPage) => ({ ...p, isOpen: p.isOpen && place !== 'right' });
  // What @@ does to a part, done to the whole body at the press of a button.
  const tidyTool = writes && openCard && cardPages.length > 0 && rightsHere(openCard).work && (
    <button
      type="button"
      className="strip-tab"
      aria-label={tr("AI로 본문 정리")}
      data-tip={tr("AI로 본문 정리")}
      onClick={() => {
        newCard.close();
        showRight();
        if (shownPage) closePage();
        // After what that changed is on screen: a card just written is rebuilt as saved, and the editor that was there
        // would take the request and drop it as it goes.
        const { id } = openCard;
        requestAnimationFrame(() => tidyBody(id));
      }}
    >
      <WandSparkles size={18} />
    </button>
  );

  const nameOf = (id: string | number) => {
    const subtask = subtaskOf(id);
    return subtask ? tr("{0} 하위 작업", { 0: cardsById.get(subtask)?.title ?? '' }) : tr("{0} 카드", { 0: cardsById.get(id as number)?.title ?? '' });
  };
  const columnNameOf = (id: string | number) => columns.find((c) => c.id === columnOf(lists, id))?.name ?? '';
  const announcements: Announcements = {
    onDragStart: ({ active }) => tr("{0}를 들었습니다.", { 0: nameOf(active.id) }),
    onDragOver: ({ over }) => (over?.id === TRASH ? tr("휴지통 위에 있습니다.") : over ? tr("{0} 컬럼 위에 있습니다.", { 0: columnNameOf(over.id) }) : undefined),
    onDragEnd: ({ active, over }) =>
      over?.id === TRASH ? tr("{0}를 휴지통에 놓았습니다.", { 0: nameOf(active.id) }) : tr("{0}를 {1} 컬럼에 놓았습니다.", { 0: nameOf(active.id), 1: columnNameOf(subtaskOf(active.id) ? over?.id ?? '' : active.id) }),
    onDragCancel: () => tr("이동을 취소했습니다."),
  };

  return (
    <div className="workspace" style={{ '--columns': Math.min(columns.length, 4), '--tabs': 2 + boardPages.length + ownPages.length, '--pages': cardPages.length + (tidyTool ? 1 : 0), '--places': CARD_PAGES.length + CARD_PARTS } as CSSProperties} data-pushed={place ?? undefined}>
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable: tr("스페이스 키로 카드를 들고, 화살표 키로 옮긴 뒤, 스페이스 키로 놓습니다. Esc 키는 취소, Enter 키는 카드 열기입니다."),
          },
        }}
        onDragStart={(e) => {
          const subtask = subtaskOf(e.active.id);
          if (subtask) setSubDrag({ id: subtask, over: null });
          else setDrag({ id: e.active.id as number, lists: visible });
        }}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setDrag(null);
          setSubDrag(null);
        }}
      >
        <div className="board" data-tutorial={boards.data?.some((b) => b.id === board.id && b.isTutorial) || undefined}>
          <div className="columns" ref={columnsRef}>
            {columns.map((column, i) => (
              <ColumnView
                key={column.id}
                boardId={board.id}
                column={column}
                isFirst={i === 0}
                total={topCards.filter((c) => c.columnId === column.id && c.id !== trashed?.id).length}
                cards={(lists[column.id] ?? []).flatMap((id) => (id === trashed?.id ? [] : (cardsById.get(id) ?? [])))}
                labels={labels}
                usersById={usersById}
                openId={openId}
                openSubtaskId={shownOpen?.parentId ? shownOpen.id : undefined}
                columns={columns}
                subtasks={subtasks}
                folded={folded}
                waiting={waiting}
                movable={movable}
                isBlocked={isBlocked(column.id)}
                isTarget={subDrag?.over === column.id}
                onToggle={toggleFolded}
                canEnter={(subtask, columnId) => canEnter(subtask, columnId, data)}
                onMoveSubtask={moveSubtask}
                draft={draft?.columnId === column.id ? { ...draft, title: newCard.active?.typedTitle ?? draft.title } : null}
                past={past[column.id] ?? 0}
                isPastShown={pastShown.includes(column.id)}
                onPast={() => setPastShown((ids) => (ids.includes(column.id) ? ids.filter((x) => x !== column.id) : [...ids, column.id]))}
              />
            ))}
          </div>
          {/* Into the trash it does not fly back to its place. */}
          <DragOverlay dropAnimation={trashed ? null : undefined}>
            {drag && cardsById.has(drag.id) && (
              <div className="card lifted" data-process={!!cardsById.get(drag.id)!.process || undefined} data-waiting={waiting.has(drag.id) || undefined}>
                <CardFace card={cardsById.get(drag.id)!} labels={labels} usersById={usersById} isDone={false} />
                <SubtaskCount subtasks={subtasks.get(drag.id)} columns={columns} isExpanded={!folded.includes(drag.id)} />
                {/* Its subtasks go with it, as they are shown under it. */}
                {!folded.includes(drag.id) && subtasks.has(drag.id) && <SubtaskRows boardId={board.id} subtasks={subtasks.get(drag.id)!} columns={columns} usersById={usersById} />}
              </div>
            )}
            {subDrag && cardsById.has(subDrag.id) && (
              <div className="card lifted subtask-lifted">
                <SubtaskRows boardId={board.id} subtasks={[cardsById.get(subDrag.id)!]} columns={columns} usersById={usersById} />
              </div>
            )}
          </DragOverlay>

          {/* Its work over: read only, until its owners open it again. */}
          {board.closedAt && (
            <p className="board-notice board-closed" role="status">
              <Archive size={16} />
              <span>{tr("{0}에 종료된 보드입니다. 읽기만 할 수 있습니다.", { 0: formatDay(board.closedAt.slice(0, 10)) })}</span>
              {writesResult && <button className="button small primary" onClick={() => setResulting(true)}><FileText size={14} />{tr("결과 문서 만들기")}</button>}
              {data.isOwner && <button className="button small" disabled={reopen.isPending} onClick={() => reopen.mutate({ method: 'DELETE', path: `/boards/${board.id}/close` })}>{tr("다시 열기")}</button>}
            </p>
          )}
          {cardNumber != null && !openCard && (home || from.error) && (
            <p className="board-notice" role="alert">
              #{cardNumber}{tr(" 카드를 찾을 수 없습니다. 삭제되었을 수 있습니다. ")}<button className="button small" onClick={() => navigate(`/b/${board.id}`)}>{tr("확인")}</button>
            </p>
          )}
        </div>
        <Splitter pushed={place} onPush={push} names={{ left: tr("보드"), right: tr("오른쪽 화면") }} />
        <Strip
          board={
            <>
              {data.canWork && (
                <button id={ADD_CARD} className="strip-tab primary" aria-label={tr("작업 추가")} data-tip={tr("작업 추가")} disabled={!columns.length} onClick={() => startCard(columns[0].id)}>
                  <Plus size={18} />
                </button>
              )}
              <Menu label={tr("보드 메뉴")} tip={tr("보드 메뉴")} className="strip-tab" trigger={<Ellipsis size={18} />}>
                {(close) => (
                  <BoardMenu
                    board={board}
                    cardCount={topCards.length}
                    onOpenGuide={() => {
                      newCard.close();
                      close();
                    }}
                    onMembers={item?.isPersonal ? undefined : () => {
                      close();
                      setMembersOpen(true);
                    }}
                    // Who sends what is on the board elsewhere: its owners who are admins.
                    onWebhooks={item?.isPersonal || !data.isOwner || !isAdmin(me) ? undefined : () => {
                      close();
                      setHooksOpen(true);
                    }}
                    onTrash={() => {
                      close();
                      setBinOpen(true);
                    }}
                    canExport={!item?.isPersonal}
                    onMoveOut={item?.isPersonal || item?.isTutorial || !data.isOwner || !isAdmin(me) ? undefined : () => {
                      close();
                      setMovingOut(true);
                    }}
                    onRename={data.isOwner ? (name) => {
                      action.mutate({ method: 'PATCH', path: `/boards/${board.id}`, body: { name } });
                      close();
                    } : undefined}
                    onCloseBoard={data.isOwner && !board.closedAt && !item?.isPersonal && !item?.isTutorial ? () => {
                      close();
                      setClosing(true);
                    } : undefined}
                    onReopen={data.isOwner && board.closedAt ? () => {
                      close();
                      reopen.mutate({ method: 'DELETE', path: `/boards/${board.id}/close` });
                    } : undefined}
                    onDelete={
                      !item?.isPersonal && data.isOwner
                        ? () => removeBoard.mutate({ method: 'DELETE', path: `/boards/${board.id}` })
                        : undefined
                    }
                  />
                )}
              </Menu>
            </>
          }
          boardPages={boardPages.map(shown)}
          ownPages={ownPages.map(shown)}
          cardPages={cardPages.map(shown)}
          cardTools={tidyTool}
          onOpen={() => {
            newCard.close();
            showRight();
            document.querySelector('.overview .panel-body')?.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          trash={<Trash isDragging={!!drag || !!subDrag} />}
        />
      </DndContext>
      {isMembersOpen && <Suspense fallback={null}><MembersDialog data={data} me={me} onClose={() => setMembersOpen(false)} /></Suspense>}
      {isClosing && <CloseBoardDialog data={data} onClose={() => setClosing(false)} />}
      {isResulting && <ResultPageDialog data={data} onClose={() => setResulting(false)} />}
      {isHooksOpen && <Suspense fallback={null}><WebhooksDialog board={board} onClose={() => setHooksOpen(false)} /></Suspense>}
      {isMovingOut && <Suspense fallback={null}><BoardMoveDialog board={board} onClose={() => setMovingOut(false)} /></Suspense>}
      {isBinOpen && <Suspense fallback={null}><TrashBinDialog board={board} onClose={() => setBinOpen(false)} /></Suspense>}
      {trashed && isAsking && (
        <TrashDialog
          card={trashed}
          subtaskCount={subtasks.get(trashed.id)?.length ?? 0}
          onClose={() => {
            setAsking(false);
            setTrashed(null);
          }}
          onDelete={() => {
            setAsking(false);
            if (openId === trashed.id) closeCard();
            const key = ['board', board.id];
            void queryClient.cancelQueries({ queryKey: key });
            queryClient.setQueryData<BoardDetail>(key, (old) => old && { ...old, cards: old.cards.filter((c) => c.id !== trashed.id && c.parentId !== trashed.id) });
            action.mutate({ method: 'DELETE', path: `/cards/${trashed.id}` }, { onError: () => setTrashed(null) });
          }}
        />
      )}
      {/* What is on the right, on its own: if it cannot be shown, the board on the left goes on. */}
      <Guard resetKey={opened}>
      {!shownCard && side === 'guide' && <GuideView board={board} canWrite={data.isOwner} users={users} me={me} onClose={closeCard} />}
      {!shownCard && side === 'process' && <ProcessPanel data={data} users={users} me={me} />}
      {!shownCard && side === 'given' && <GivenView data={data} users={users} me={me} />}
      {!shownCard && side === 'report' && <WeeklyReport data={data} users={users} me={me} />}
      {/* Out of sight it would keep asking the AI for a summary. */}
      {!shownCard && !side && place !== 'right' && <Overview data={data} users={users} me={me} />}
      {shownPage && <CardPageView page={shownPage} card={openCard!} board={home!} path={openPath!} users={users} canWork={home!.canWork && rightsOf(openCard!, home!.cards, me.id, !boards.data?.some((b) => b.id === home!.board.id), isSuper(me)).work} onClose={closePage} />}
      {shownCard && !shownPage && (
        <CardPanel
          key={isWriting ? `new-${newCard.active!.key}` : shownCard.id}
          // Who it is for is told once the card is closed.
          card={isWriting ? { ...shownCard, assigneeId: newCard.active!.fields.assigneeId } : shownCard}
          board={draft ? data : home!}
          users={users}
          me={me}
          onSave={(patch) => (isWriting ? newCard.save(patch) : saveCard(shownCard.id, patch))}
          onClose={closeCard}
          pathTo={(boardId, number) => (item?.isPersonal ? cardPath(board.id, number, boardId) : cardPath(boardId, number))}
          onAttach={attach}
          writing={
            isWriting
              ? {
                  body: newCard.active!.fields.description,
                  onTypeTitle: newCard.typeTitle,
                  onNext: () => startCard(shownCard.columnId),
                }
              : undefined
          }
        />
      )}
      </Guard>
    </div>
  );
}
