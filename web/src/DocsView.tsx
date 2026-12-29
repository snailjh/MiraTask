import { t as tr, messages } from './i18n.ts';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookText, ChevronRight, Ellipsis, FileText, House, Link2, ListTree, Plus, Search, Star, TrashIcon, WandSparkles, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { type CSSProperties, type DragEvent, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { headingsOf, isWithin, outline, pagesAbove, pagesUnder, treeOrder } from '../../shared/pages.ts';
import { searchWords } from '../../shared/search.ts';
import { NO_RIGHTS, pageRightsOf } from '../../shared/ownership.ts';
import { isAdmin, isSuper, type Backlink, type BoardDetail, type Card, type User } from '../../shared/types.ts';
import { api, queryClient, useAction, useAiEnabled, useBoards, useCard, useSaveCard, useStarPage } from './api.ts';
import { BoardTalk, BoardTalkForm, useBoardChat } from './BoardChat.tsx';
import { BoardMenu } from './BoardColumn.tsx';
import { CARD_PAGES, CardPageView } from './CardPages.tsx';
import { tidyBody } from './tidy.ts';
import { Splitter, usePushed } from './Splitter.tsx';
import { Strip, type StripPage } from './Strip.tsx';
import { formatTime } from './format.ts';
import { CardPanel } from './CardPanel.tsx';
import { GuideView } from './GuideView.tsx';
import { BoardMoveDialog, MembersDialog, TrashBinDialog } from './lazyParts.tsx';
import { useFileDrop, useNewsRead } from './openCard.ts';
import { type CardPage, cardPath, linkTo, navigate, type Side } from './router.ts';
import { Dialog, Menu, StarButton, toast } from './ui.tsx';
import { Guard } from './Guard.tsx';
import { upload } from './uploads.ts';

/** What a new page starts with: nothing, or the parts that a document of that kind has. */
const TEMPLATES = messages([
  { id: 'blank', name: '빈 페이지', headings: [] as string[] },
  { id: 'tech', name: '기술 문서', headings: ['개요', '구성', '설치·설정', '사용법', '변경 이력'] },
  { id: 'work', name: '업무 문서', headings: ['목적', '절차', '담당', '참고'] },
]);

/** Where a page that is dragged over another goes: before it, under it, or after it. */
type Drop = { id: number; at: 'before' | 'inside' | 'after' };

const FOLDED = 'mira.pagesFolded';
/** The pages whose pages are hidden in the tree. The others show them. */
function useFoldedPages(boardId: number) {
  const key = `${FOLDED}.${boardId}`;
  const [ids, setIds] = useState<Set<number>>(() => new Set(JSON.parse(localStorage.getItem(key) ?? '[]')));
  const set = (next: Set<number>) => {
    localStorage.setItem(key, JSON.stringify([...next]));
    setIds(next);
  };
  const toggle = (id: number) => {
    const next = new Set(ids);
    if (!next.delete(id)) next.add(id);
    set(next);
  };
  const open = (opened: number[]) => opened.some((id) => ids.has(id)) && set(new Set([...ids].filter((id) => !opened.includes(id))));
  return [ids, toggle, open] as const;
}

/**
 * A board of documents, as a wiki: the tree of its pages on the left, and the page that is open on the right, wide
 * enough to read. Without a page open, the board itself: its pages last written on, and the AI to ask about them.
 */
export function DocsView({ data, users, me, cardNumber, cardPage, side }: { data: BoardDetail; users: User[]; me: User; cardNumber: number | null; cardPage: CardPage | null; side: Side | null }) {
  const { board, cards } = data;
  const boards = useBoards();
  const item = boards.data?.find((b) => b.id === board.id);
  const saveCard = useSaveCard();
  const action = useAction();
  const removeBoard = useAction(() => navigate('/', { replace: true }));
  const [isMembersOpen, setMembersOpen] = useState(false);
  const [isBinOpen, setBinOpen] = useState(false);
  const [isMovingOut, setMovingOut] = useState(false);
  const [newId, setNewId] = useState<number | null>(null);
  const [folded, toggleFolded, unfold] = useFoldedPages(board.id);
  const open = cards.find((c) => c.number === cardNumber);
  const above = useMemo(() => (open ? pagesAbove(cards, open.id) : []), [cards, open]);
  // What leads to the open page is unfolded, so that it can be seen in the tree.
  useEffect(() => {
    if (above.length) unfold(above.map((p) => p.id));
  }, [open?.id]);

  const create = async (parentId: number | null, template = TEMPLATES[0]) => {
    if (parentId !== null) unfold([parentId]);
    const made = await action.mutateAsync({
      method: 'POST',
      path: `/boards/${board.id}/cards`,
      body: { columnId: data.columns[0].id, title: tr("새 페이지"), pageParentId: parentId, ...(template.headings.length && { description: outline(template.headings) }) },
    });
    setNewId(made.id);
    navigate(cardPath(board.id, made.number));
  };

  const pathOf = (c: Pick<Card, 'number'>) => cardPath(board.id, c.number);
  const close = () => navigate(open?.pageParentId ? pathOf(cards.find((c) => c.id === open.pageParentId) ?? { number: 0 }) : `/b/${board.id}`);
  const attach = (file: File) => upload(open!.id, file);
  useFileDrop(cards, open?.id, attach);
  useNewsRead(open?.id);

  // The strip between the tree and the right side, as on every board: what the board has, and what the open page has.
  const [pushed, setPushed] = usePushed('mira.pushed');
  const showRight = () => setPushed((p) => (p === 'right' ? null : p));
  const opened = [cardNumber, cardPage, side].join();
  const [lastOpened, setLastOpened] = useState('');
  if (opened !== lastOpened) {
    setLastOpened(opened);
    if (cardNumber !== null || side) showRight();
  }
  const writes = useAiEnabled('writing');
  const rights = open && (data.canWork ? pageRightsOf(open, me.id, data.isOwner, isSuper(me)) : NO_RIGHTS);
  const boardPages: StripPage[] = [{ name: tr("문서 홈"), Icon: House, path: `/b/${board.id}`, isOpen: !open && !side }];
  const cardPages: StripPage[] = open
    ? CARD_PAGES.filter((p) => p.id === 'versions').map(({ id, name, Icon }) => ({ name, Icon, path: cardPage === id ? pathOf(open) : `${pathOf(open)}/${id}`, isOpen: cardPage === id }))
    : [];
  const shown = (p: StripPage) => ({ ...p, isOpen: p.isOpen && pushed !== 'right' });
  const tidyTool = writes && open && rights?.work && (
    <button
      type="button"
      className="strip-tab"
      aria-label={tr("AI로 본문 정리")}
      data-tip={tr("AI로 본문 정리")}
      onClick={() => {
        showRight();
        if (cardPage) navigate(pathOf(open));
        const { id } = open;
        requestAnimationFrame(() => tidyBody(id));
      }}
    >
      <WandSparkles size={18} />
    </button>
  );
  /** A page dragged from the tree to the trash, which is asked about before it goes. */
  const [dragged, setDragged] = useState<number | null>(null);
  const [trashed, setTrashed] = useState<Card | null>(null);
  const mayRemove = (c: Card) => data.canWork && pageRightsOf(c, me.id, data.isOwner, isSuper(me)).remove;

  return (
    <div className="workspace docs-space" style={{ '--columns': BOARD_COLUMNS, '--tabs': 2 + boardPages.length, '--pages': cardPages.length + (tidyTool ? 1 : 0), '--places': CARD_PAGES.length + 3 } as CSSProperties} data-pushed={pushed ?? undefined}>
      <aside className="docs-tree" aria-label={tr("페이지 트리")}>
        <header>
          <h2><BookText size={16} /><span>{board.name}</span></h2>
        </header>
        <PageTree data={data} openId={open?.id} folded={folded} onToggle={toggleFolded} onAdd={data.canWork ? (id) => void create(id) : undefined} pathOf={pathOf} dragged={dragged} onDrag={setDragged} />
      </aside>
      {/* The tree starts at its narrowest, and the page has the rest. */}
      <Splitter pushed={pushed} onPush={setPushed} names={{ left: tr("페이지 트리"), right: tr("오른쪽 화면") }} kept="mira.split.docs" home={0} />
      <Strip
        board={
          <>
            {data.canWork && <NewPageMenu onPick={(t) => void create(null, t)} />}
            <Menu label={tr("보드 메뉴")} tip={tr("보드 메뉴")} className="strip-tab" trigger={<Ellipsis size={18} />}>
              {(closeMenu) => (
                <BoardMenu
                  board={board}
                  cardCount={cards.length}
                  isDocs
                  onOpenGuide={closeMenu}
                  onMembers={() => {
                    closeMenu();
                    setMembersOpen(true);
                  }}
                  onTrash={() => {
                    closeMenu();
                    setBinOpen(true);
                  }}
                  canExport
                  onMoveOut={data.isOwner && isAdmin(me) ? () => {
                    closeMenu();
                    setMovingOut(true);
                  } : undefined}
                  onRename={data.isOwner ? (name) => {
                    action.mutate({ method: 'PATCH', path: `/boards/${board.id}`, body: { name } });
                    closeMenu();
                  } : undefined}
                  onDelete={data.isOwner && isAdmin(me) ? () => removeBoard.mutate({ method: 'DELETE', path: `/boards/${board.id}` }) : undefined}
                />
              )}
            </Menu>
          </>
        }
        boardPages={boardPages.map(shown)}
        ownPages={[]}
        cardPages={cardPages.map(shown)}
        cardTools={tidyTool}
        onOpen={showRight}
        trash={data.canWork && <PageTrash isDragging={dragged !== null} onDrop={() => {
          const page = cards.find((c) => c.id === dragged);
          setDragged(null);
          if (!page) return;
          if (!mayRemove(page)) return toast(tr("페이지를 만든 사람이나 보드 오너만 할 수 있습니다."));
          setTrashed(page);
        }} />}
      />
      {/* What is on the right, on its own: if it cannot be shown, the tree on the left goes on. */}
      <Guard resetKey={`${open?.id}-${cardPage}-${side}`}>
      {side === 'guide' && !open && <GuideView board={board} canWrite={data.isOwner} users={users} me={me} onClose={() => navigate(`/b/${board.id}`)} />}
      {!side && !open && <DocsHome data={data} users={users} pathOf={pathOf} onCreate={data.canWork ? (t) => void create(null, t) : undefined} hasTalk={!!item} />}
      {cardNumber !== null && !open && (
        <div className="docs-missing">
          <p role="alert">{tr("페이지를 찾을 수 없습니다. 삭제되었을 수 있습니다.")}</p>
          <a className="button" {...linkTo(`/b/${board.id}`)}>{tr("문서 보드로")}</a>
        </div>
      )}
      {open && cardPage && <CardPageView page={cardPage} card={open} board={data} path={pathOf(open)} users={users} canWork={!!rights?.work} onClose={() => navigate(pathOf(open))} />}
      {open && !cardPage && (
        <CardPanel
          key={open.id}
          card={open}
          board={data}
          users={users}
          me={me}
          onSave={(patch) => saveCard(open.id, patch)}
          onClose={close}
          pathTo={(boardId, number) => cardPath(boardId, number)}
          onAttach={attach}
          page={{
            isNew: newId === open.id,
            top: <Crumbs board={data} above={above} pathOf={pathOf} />,
            lead: <Contents page={open} />,
            end: <PageEnd page={open} data={data} pathOf={pathOf} onAdd={data.canWork ? () => void create(open.id) : undefined} />,
          }}
        />
      )}
      </Guard>
      {isMembersOpen && <Suspense fallback={null}><MembersDialog data={data} me={me} onClose={() => setMembersOpen(false)} /></Suspense>}
      {isBinOpen && <Suspense fallback={null}><TrashBinDialog board={board} isDocs onClose={() => setBinOpen(false)} /></Suspense>}
      {isMovingOut && <Suspense fallback={null}><BoardMoveDialog board={board} onClose={() => setMovingOut(false)} /></Suspense>}
      {trashed && (
        <Dialog label={tr("페이지 삭제")} className="trash-dialog" onClose={() => setTrashed(null)}>
          <h2>{tr("페이지를 삭제할까요?")}</h2>
          <p className="card-line">{trashed.title}</p>
          <p className="muted">
            {cards.some((c) => c.pageParentId === trashed.id) && tr("하위 페이지 {0}개는 지우거나 옮기지 않고 한 단계 위로 올라갑니다.", { 0: cards.filter((c) => c.pageParentId === trashed.id).length }) + ' '}
            {tr("30일 안에는 보드 메뉴의 '지운 페이지'에서 되살릴 수 있습니다.")}
          </p>
          <div className="form-actions">
            <button className="button" data-autofocus onClick={() => setTrashed(null)}>{tr("취소")}</button>
            <button className="button danger" onClick={() => {
              const page = trashed;
              setTrashed(null);
              if (open?.id === page.id) close();
              action.mutate({ method: 'DELETE', path: `/cards/${page.id}` });
            }}>{tr("삭제")}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** At the bottom of the strip: a page dragged from the tree is let go here to be deleted. */
function PageTrash({ isDragging, onDrop }: { isDragging: boolean; onDrop: () => void }) {
  const [isOver, setOver] = useState(false);
  return (
    <div
      className="strip-tab trash"
      data-active={isDragging || undefined}
      data-over={isOver || undefined}
      data-tip={isDragging ? undefined : tr("휴지통: 페이지를 끌어다 놓으면 삭제")}
      onDragOver={(e) => {
        if (!isDragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop();
      }}
    >
      <TrashIcon size={18} aria-label={tr("휴지통")} />
    </div>
  );
}

function NewPageMenu({ onPick, label = tr("새 페이지") }: { onPick: (template: (typeof TEMPLATES)[number]) => void; label?: string }) {
  return (
    <Menu label={label} tip={label} className="strip-tab primary docs-new" trigger={<Plus size={18} />}>
      {(close) => TEMPLATES.map((t) => (
        <button key={t.id} onClick={() => { close(); onPick(t); }}>
          <FileText size={16} /> {t.name}
          {t.headings.length > 0 && <span className="menu-note">{t.headings.join(' · ')}</span>}
        </button>
      ))}
    </Menu>
  );
}

/** Where the open page is: the board and the pages above it. */
function Crumbs({ board, above, pathOf }: { board: BoardDetail; above: Card[]; pathOf: (c: Card) => string }) {
  return (
    <nav className="crumbs" aria-label={tr("페이지 위치")}>
      <a {...linkTo(`/b/${board.board.id}`)}>{board.board.name}</a>
      {above.map((p) => (
        <span key={p.id}>
          <ChevronRight size={12} />
          <a {...linkTo(pathOf(p))}>{p.title}</a>
        </span>
      ))}
    </nav>
  );
}

/**
 * The pages in a tree, which can be folded. A page is dragged before another, after it, or into it; or, from the
 * keyboard, moved with the buttons of its menu.
 */
/** The tree is at least as wide as a new board of work, of three columns, is: the same on both kinds of board. */
const BOARD_COLUMNS = 3;

function PageTree({ data, openId, folded, onToggle, onAdd, pathOf, dragged, onDrag: setDragged }: { data: BoardDetail; openId?: number; folded: Set<number>; onToggle: (id: number) => void; onAdd?: (parentId: number) => void; pathOf: (c: Card) => string; dragged: number | null; onDrag: (id: number | null) => void }) {
  const { cards } = data;
  const action = useAction();
  const [query, setQuery] = useState('');
  const [drop, setDrop] = useState<Drop | null>(null);
  const under = useMemo(() => pagesUnder(cards), [cards]);
  const words = searchWords(query);
  const found = words.length ? cards.filter((c) => words.every((w) => c.title.toLowerCase().includes(w))) : null;
  const rows = found ? found.map((page) => ({ page, depth: 0 })) : treeOrder(cards, folded);
  const canMove = data.canWork;
  const onStar = useStarPage();
  const starred = new Set(data.starred);
  const favorites = (data.starred ?? []).flatMap((id) => cards.find((c) => c.id === id) ?? []);
  const star = (page: Card) => <StarButton name={page.title} isStarred={starred.has(page.id)} onClick={() => onStar(data.board.id, page.id)} />;

  /** Puts a page where it is dropped, at once here and then on the server. */
  const put = (id: number, parentId: number | null, afterId: number | null, beforeId: number | null) => {
    const key = ['board', data.board.id];
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<BoardDetail>(key, (old) => {
      if (!old) return old;
      const siblings = (pagesUnder(old.cards).get(parentId) ?? []).filter((c) => c.id !== id).map((c) => c.id);
      const at = afterId !== null ? siblings.indexOf(afterId) + 1 : beforeId !== null ? Math.max(0, siblings.indexOf(beforeId)) : siblings.length;
      const order = [...siblings.slice(0, at), id, ...siblings.slice(at)];
      return { ...old, cards: old.cards.map((c) => (order.includes(c.id) ? { ...c, pageParentId: parentId, pagePosition: order.indexOf(c.id) } : c)) };
    });
    action.mutate({ method: 'POST', path: `/cards/${id}/page`, body: { parentId, afterId, beforeId } });
  };

  const placeAt = (id: number, { id: target, at }: Drop) => {
    if (isWithin(cards, target, id)) return toast(tr("페이지를 그 아래의 페이지로 옮길 수 없습니다."));
    const page = cards.find((c) => c.id === target)!;
    if (at === 'inside') {
      if (folded.has(target)) onToggle(target);
      return put(id, target, (under.get(target) ?? []).filter((c) => c.id !== id).at(-1)?.id ?? null, null);
    }
    const parentId = page.pageParentId ?? null;
    return at === 'before' ? put(id, parentId, null, target) : put(id, parentId, target, null);
  };

  /** From the menu of a page, by the keyboard: up or down among its own, out to its parent's level, or into the one above. */
  const step = (page: Card, way: 'up' | 'down' | 'out' | 'in') => {
    const parentId = page.pageParentId ?? null;
    const siblings = under.get(parentId) ?? [];
    const i = siblings.findIndex((c) => c.id === page.id);
    if (way === 'up' && i > 0) put(page.id, parentId, null, siblings[i - 1].id);
    if (way === 'down' && i < siblings.length - 1) put(page.id, parentId, siblings[i + 1].id, null);
    if (way === 'out' && parentId !== null) put(page.id, cards.find((c) => c.id === parentId)?.pageParentId ?? null, parentId, null);
    if (way === 'in' && i > 0) placeAt(page.id, { id: siblings[i - 1].id, at: 'inside' });
  };

  const onOver = (e: DragEvent, target: number) => {
    if (dragged === null || isWithin(cards, target, dragged)) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - box.top) / box.height;
    const at = y < 0.3 ? 'before' : y > 0.7 ? 'after' : 'inside';
    if (drop?.id !== target || drop.at !== at) setDrop({ id: target, at });
  };

  return (
    <>
      <label className="docs-search">
        <Search size={14} />
        <input type="search" placeholder={tr("페이지 제목 찾기")} aria-label={tr("페이지 제목 찾기")} value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && <button className="icon-button" aria-label={tr("지우기")} onClick={() => setQuery('')}><X size={14} /></button>}
      </label>
      {!found && favorites.length > 0 && (
        <section className="page-favorites" aria-label={tr("즐겨찾기")}>
          <h3><Star size={12} />{tr("즐겨찾기")}</h3>
          <ul>
            {favorites.map((page) => (
              <li key={page.id} className="page-row" data-current={page.id === openId || undefined}>
                <FileText size={14} />
                <a {...linkTo(pathOf(page))} aria-current={page.id === openId ? 'page' : undefined}>{page.title}</a>
                {star(page)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!cards.length && <p className="muted docs-empty">{tr("아직 페이지가 없습니다.")}</p>}
      {found && !found.length && <p className="muted docs-empty">{tr("맞는 페이지가 없습니다.")}</p>}
      <ul className="page-tree" role="tree" aria-label={tr("페이지")} onDragEnd={() => { setTimeout(() => setDragged(null)); setDrop(null); }}>
        {rows.map(({ page, depth }) => {
          const hasPages = !found && (under.get(page.id)?.length ?? 0) > 0;
          const isFolded = folded.has(page.id);
          const siblings = under.get(page.pageParentId ?? null) ?? [];
          const i = siblings.findIndex((c) => c.id === page.id);
          return (
            <li
              key={page.id}
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={hasPages ? !isFolded : undefined}
              aria-selected={page.id === openId}
              data-drop={drop?.id === page.id ? drop.at : undefined}
              data-dragged={dragged === page.id || undefined}
              style={{ '--depth': depth } as CSSProperties}
              draggable={canMove && !found}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', page.title);
                setDragged(page.id);
              }}
              onDragOver={(e) => onOver(e, page.id)}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged !== null && drop && dragged !== drop.id) placeAt(dragged, drop);
                setDragged(null);
                setDrop(null);
              }}
            >
              <div className="page-row">
                {hasPages ? (
                  <button className="icon-button fold" aria-label={isFolded ? tr("{0} 펼치기", { 0: page.title }) : tr("{0} 접기", { 0: page.title })} onClick={() => onToggle(page.id)}>
                    <ChevronRight size={14} data-open={!isFolded || undefined} />
                  </button>
                ) : <span className="fold" />}
                <a {...linkTo(pathOf(page))} aria-current={page.id === openId ? 'page' : undefined} draggable={false}>{page.title}</a>
                {onAdd && !found && (
                  <button className="icon-button add" aria-label={tr("{0} 아래에 페이지 추가", { 0: page.title })} title={tr("하위 페이지 추가")} onClick={() => onAdd(page.id)}>
                    <Plus size={14} />
                  </button>
                )}
                {canMove && !found && (
                  <Menu label={tr("{0} 옮기기", { 0: page.title })} title={tr("옮기기")} className="move" trigger={<Ellipsis size={14} />}>
                    {(close) => (
                      <>
                        <button disabled={i <= 0} onClick={() => { close(); step(page, 'up'); }}><ArrowUp size={16} />{tr(" 위로")}</button>
                        <button disabled={i >= siblings.length - 1} onClick={() => { close(); step(page, 'down'); }}><ArrowDown size={16} />{tr(" 아래로")}</button>
                        <button disabled={i <= 0} onClick={() => { close(); step(page, 'in'); }}><ArrowRight size={16} />{tr(" 위 페이지의 하위로")}</button>
                        <button disabled={page.pageParentId == null} onClick={() => { close(); step(page, 'out'); }}><ArrowLeft size={16} />{tr(" 한 단계 위로")}</button>
                      </>
                    )}
                  </Menu>
                )}
                {star(page)}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Above the body of a page, once it has headings: what is in it, each leading there. */
function Contents({ page }: { page: Card }) {
  const body = useCard(page.id).data?.description;
  const headings = useMemo(() => headingsOf(body), [body]);
  const own = useRef<HTMLElement>(null);
  const goTo = (i: number) => {
    const shown = own.current?.closest('.panel-body')?.querySelectorAll(':is(.tiptap, .prose) :is(h1, h2, h3, h4, h5, h6)');
    shown?.[i]?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  if (headings.length < 2) return null;
  return (
    <nav className="page-toc" aria-label={tr("목차")} ref={own}>
      <h3>{tr("목차")}</h3>
      <ol>
        {headings.map((h, i) => (
          <li key={i} style={{ '--level': Math.min(h.level, 4) - 1 } as CSSProperties}>
            <button className="link" onClick={() => goTo(i)}>{h.text}</button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** After the body of a page: the pages under it, and what links to it. */
function PageEnd({ page, data, pathOf, onAdd }: { page: Card; data: BoardDetail; pathOf: (c: Card) => string; onAdd?: () => void }) {
  const pages = pagesUnder(data.cards).get(page.id) ?? [];
  const links = useQuery({ queryKey: ['card', page.id, 'backlinks'], queryFn: () => api<Backlink[]>('GET', `/cards/${page.id}/backlinks`) });
  return (
    <div className="page-end">
      <section data-section="pages" aria-label={tr("하위 페이지")}>
        <h3><ListTree size={16} />{tr("하위 페이지")} {pages.length > 0 && <span className="count">{pages.length}</span>}</h3>
        {pages.length > 0 && <ul className="page-links">{pages.map((p) => <li key={p.id}><a {...linkTo(pathOf(p))}><FileText size={14} />{p.title}</a></li>)}</ul>}
        {onAdd && <button className="button small" onClick={onAdd}><Plus size={14} />{tr("하위 페이지 추가")}</button>}
      </section>
      {!!links.data?.length && (
        <section data-section="backlinks" aria-label={tr("이 페이지를 가리키는 문서")}>
          <h3><Link2 size={16} />{tr("이 페이지를 가리키는 문서")} <span className="count">{links.data.length}</span></h3>
          <ul className="page-links">
            {links.data.map((l) => (
              <li key={l.id}>
                <a {...linkTo(cardPath(l.boardId, l.number))}>
                  <FileText size={14} />{l.title}
                  {l.boardId !== data.board.id && <span className="muted"> · {l.boardName}</span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The board itself, with no page open: what was written last, and the AI to ask about the pages. */
function DocsHome({ data, users, pathOf, onCreate, hasTalk }: { data: BoardDetail; users: User[]; pathOf: (c: Card) => string; onCreate?: (template: (typeof TEMPLATES)[number]) => void; hasTalk: boolean }) {
  const chat = useBoardChat(data.board.id);
  const recent = data.cards.toSorted((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')).slice(0, 12);
  const known = data.cards.map((c) => ({ id: c.id, number: c.number, title: c.title, path: pathOf(c), hasAssignee: false }));
  return (
    <section className="docs-home overview" aria-label={data.board.name}>
      <header className="panel-header"><h2><BookText size={18} />{data.board.name}</h2></header>
      <div className="panel-body">
        {onCreate && (
          <section aria-label={tr("새 페이지")}>
            <h3>{tr("새 페이지")}</h3>
            <div className="page-templates">
              {TEMPLATES.map((t) => (
                <button key={t.id} className="page-template" onClick={() => onCreate(t)}>
                  <FileText size={18} />
                  <strong>{t.name}</strong>
                  <span className="muted">{t.headings.length ? t.headings.join(' · ') : tr("제목만 있는 페이지")}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        <section aria-label={tr("최근 수정한 페이지")}>
          <h3>{tr("최근 수정한 페이지")}</h3>
          {recent.length ? (
            <ul className="page-links">
              {recent.map((p) => (
                <li key={p.id}>
                  <a {...linkTo(pathOf(p))}><FileText size={14} />{p.title}<span className="muted"> · {formatTime(p.updatedAt!)}</span></a>
                </li>
              ))}
            </ul>
          ) : <p className="muted">{tr("아직 페이지가 없습니다. 기술 문서나 업무 문서 틀로 시작해 보세요.")}</p>}
        </section>
        {hasTalk && <BoardTalk chat={chat} data={data} cards={known} users={users} />}
      </div>
      {hasTalk && <BoardTalkForm chat={chat} placeholder={tr("이 문서들에 대해 AI에게 묻기. 예: 백업은 어떤 순서로 하나요?")} />}
    </section>
  );
}
