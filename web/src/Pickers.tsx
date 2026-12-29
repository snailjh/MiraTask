import { t as tr } from './i18n.ts';
import { BookText, ChevronDown, CircleUserRound, GraduationCap, type LucideIcon, Plus, Search, SquareKanban, Star, Workflow } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { searchWords } from '../../shared/search.ts';
import type { BoardItem, BoardKind } from '../../shared/types.ts';
import { queryClient, useAction, useBoards } from './api.ts';
import { formatDay } from './format.ts';
import { follow, linkTo, navigate } from './router.ts';
import { isEnter, Menu, PrivateMark, PublicMark, Tick } from './ui.tsx';

export function useCreateBoard() {
  const action = useAction();
  return async (name: string, kind: BoardKind = 'tasks') => {
    const { id } = await action.mutateAsync({ method: 'POST', path: '/boards', body: { name, kind } });
    navigate(`/b/${id}`);
  };
}

export function useCreateTemplate() {
  const action = useAction();
  return async (name: string) => {
    const { id } = await action.mutateAsync({ method: 'POST', path: '/processes', body: { name } });
    // The page shows the first template while it does not know the new one.
    await queryClient.invalidateQueries({ queryKey: ['processes'] });
    navigate(`/templates/${id}`);
  };
}

/** Puts a board among the user's favorites or takes it out, at once on the screen and then on the server. */
function useStar() {
  const action = useAction();
  return (item: { id: number; isStarred?: boolean }) => {
    const starredAt = item.isStarred ? null : new Date().toISOString();
    queryClient.setQueryData<BoardItem[]>(['boards'], (boards) => boards?.map((b) => (b.id === item.id ? { ...b, starredAt } : b)));
    action.mutate({ method: item.isStarred ? 'DELETE' : 'PUT', path: `/boards/${item.id}/star` });
  };
}

type Kind = Pick<BoardItem, 'isProcess' | 'isPersonal'> & { isTutorial?: boolean; kind?: BoardKind };

/** The kinds of boards, as the lists group them and as new ones are made; and the favorites of the user. */
export type Group = 'own' | 'star' | 'tasks' | 'docs' | 'process' | 'closed';
const groupOf = (board: Kind | undefined): Group =>
  board?.isPersonal || board?.isTutorial ? 'own' : board?.isProcess ? 'process' : board?.kind === 'docs' ? 'docs' : 'tasks';
/** Each kind, with what a new one is for. */
type Kinds = Exclude<Group, 'own' | 'star' | 'closed'>;
const KINDS: Record<Kinds, { Icon: LucideIcon; kind: () => string; make: () => string; about: () => string }> = {
  tasks: { Icon: SquareKanban, kind: () => tr("칸반 보드"), make: () => tr("새 칸반 보드"), about: () => tr("할 일을 카드로 만들어 칸을 옮기며 관리합니다") },
  docs: { Icon: BookText, kind: () => tr("문서 보드"), make: () => tr("새 문서 보드"), about: () => tr("페이지를 쓰고 트리로 묶어 둡니다") },
  process: { Icon: Workflow, kind: () => tr("프로세스"), make: () => tr("새 프로세스"), about: () => tr("순서가 있는 업무를 단계로 짜 두고 되풀이합니다") },
};
/** A new one of a kind: its icon with a plus, and what it is for under its name. */
const NewOf = ({ group }: { group: Kinds }) => {
  const { Icon, make, about } = KINDS[group];
  return (
    <>
      <span className="new-mark"><Icon size={16} /><Plus size={12} /></span>
      <span className="picker-item"><b>{make()}</b><small>{about()}</small></span>
    </>
  );
};

/** How the lists tell boards apart. */
export const kindOf = (board: Kind | undefined): { Icon: LucideIcon; kind: string } => {
  if (board?.isPersonal) return { Icon: CircleUserRound, kind: tr("내 보드") };
  if (board?.isTutorial) return { Icon: GraduationCap, kind: tr("튜토리얼") };
  const { Icon, kind } = KINDS[groupOf(board) as Kinds];
  return { Icon, kind: kind() };
};

/** The user's own board and the 시작하기 one of the tutorial, then boards by kind: of tasks, of documents, processes. */
export const inListOrder = <T extends Kind>(boards: T[]): T[] => {
  const rank = (b: T) => (b.isPersonal ? 0 : b.isTutorial ? 1 : ({ tasks: 2, docs: 3, process: 4 } as const)[groupOf(b) as Kinds]);
  return boards.toSorted((a, b) => rank(a) - rank(b));
};

/**
 * In the top bar: boards, the user's own one first, and the processes that were made from templates, which are boards too.
 * `homePath` leads to the one used last.
 */
/** `mayCreate`: whether the user makes boards, as 서브관리자 and 슈퍼관리자 do. */
export function BoardPicker({ openId, homePath, mayCreate }: { openId: number | null; homePath: string; mayCreate: boolean }) {
  const boards = useBoards().data ?? [];
  const create = useCreateBoard();
  const star = useStar();
  const left = (count: number) => (count ? tr("남은 작업 {0}개", { 0: count }) : tr("남은 작업 없음"));
  // The user's own and 시작하기 boards, then their favorites in the order they were put there, then the rest by kind;
  // and last those that were closed, the latest first.
  const listed = inListOrder(boards);
  const isOwn = (b: BoardItem) => b.isPersonal || b.isTutorial;
  const inUse = listed.filter((b) => !b.closedAt);
  const starred = inUse.filter((b) => !isOwn(b) && b.starredAt).sort((a, b) => a.starredAt!.localeCompare(b.starredAt!));
  const closed = listed.filter((b) => b.closedAt).sort((a, b) => b.closedAt!.localeCompare(a.closedAt!));
  const ordered = [...inUse.filter(isOwn), ...starred, ...inUse.filter((b) => !isOwn(b) && !b.starredAt), ...closed];
  const items = ordered.map((b): Item => ({
    id: b.id,
    name: b.isPersonal ? tr("내 작업") : b.isTutorial ? tr("시작하기") : b.name,
    path: `/b/${b.id}`,
    ...kindOf(b),
    group: b.closedAt ? 'closed' : !isOwn(b) && b.starredAt ? 'star' : groupOf(b),
    isStarred: isOwn(b) || b.closedAt ? undefined : !!b.starredAt,
    isClosed: !!b.closedAt,
    isProcess: b.isProcess,
    reach: b.isPersonal || b.isTutorial ? undefined : b.isPublic ? 'public' : 'private',
    about: b.isManual ? [tr("페이지 {0}개", { 0: b.cards }), tr("읽기 전용")] : b.closedAt ? [tr("{0} 종료", { 0: formatDay(b.closedAt.slice(0, 10)) })] : [b.isProcess ? tr("진행 {0}/{1}", { 0: b.cards - b.openCards, 1: b.cards }) : b.kind === 'docs' ? tr("페이지 {0}개", { 0: b.cards }) : left(b.openCards)],
  }));
  const open = items.find((i) => i.id === openId);
  const { Icon = SquareKanban, kind } = open ?? kindOf(undefined);
  return (
    <nav className="pickers" aria-label={tr("보드")}>
      <div className="picker" data-current={!!open || undefined} data-process={open?.isProcess || undefined}>
        <a {...linkTo(open?.path ?? homePath)} aria-label={kind} title={kind} aria-current={open ? 'page' : undefined}><Icon size={16} /></a>
        <Picker kind={tr("보드")} openId={open?.id} items={items} onCreate={mayCreate ? create : undefined} processPath={mayCreate ? '/templates' : undefined} onStar={star} />
      </div>
    </nav>
  );
}

interface Item {
  id: number;
  name: string;
  path: string;
  Icon?: LucideIcon;
  /** What the icon says. */
  kind?: string;
  /** Under which heading it is listed. */
  group?: Group;
  /** Among the user's favorites; none for what cannot be one. */
  isStarred?: boolean;
  /** A board whose work is over, listed last and quieter. */
  isClosed?: boolean;
  isProcess?: boolean;
  /** Whether the whole team sees the board, or only its members; none for one's own and the 시작하기 board. */
  reach?: 'public' | 'private';
  about: (string | false)[];
}

/** A name that opens a list to choose from, as with the model in an AI chat. */
type Lists = { onCreate?: (name: string, kind?: BoardKind) => Promise<void>; processPath?: string; onStar?: (item: Item) => void };

function Picker(props: { kind: string; openId: number | undefined; items: Item[] } & Lists) {
  const { kind, items, openId } = props;
  const open = items.find((i) => i.id === openId);
  return (
    <Menu
      label={open ? `${kind}: ${open.name}` : tr("{0} 선택", { 0: kind })}
      className="picker-name"
      trigger={<><span>{open?.name ?? tr("{0} 선택", { 0: kind })}</span>{open?.reach === 'private' ? <PrivateMark /> : open?.reach === 'public' && <PublicMark />} <ChevronDown size={16} /></>}
    >
      {(close) => <PickerList kind={kind} items={items} openId={openId} onCreate={props.onCreate} processPath={props.processPath} onStar={props.onStar} close={close} />}
    </Menu>
  );
}

function PickerList(props: { kind: string; items: Item[]; openId: number | undefined; close: () => void } & Lists) {
  const { kind, items, openId, close } = props;
  const [adding, setAdding] = useState<BoardKind | null>(null);
  const [text, setText] = useState('');
  const [index, setIndex] = useState(-1);
  const list = useRef<HTMLUListElement>(null);
  const words = searchWords(text);
  const found = items.filter((i) => words.every((w) => i.name.normalize('NFC').toLowerCase().includes(w)));
  // The open one is chosen until something is typed, then the first that is found.
  const chosen = found.length ? Math.min(index < 0 ? Math.max(0, found.findIndex((i) => i.id === openId)) : index, found.length - 1) : -1;
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);
  return (
    <>
      {items.length > 0 && (
        <label className="search picker-search">
          <Search size={16} />
          <input
            type="search"
            autoFocus
            role="combobox"
            aria-label={tr("{0} 찾기", { 0: kind })}
            aria-expanded
            aria-controls="picker-items"
            aria-activedescendant={chosen >= 0 ? `picker-${found[chosen].id}` : undefined}
            autoComplete="off"
            placeholder={tr("{0} 찾기", { 0: kind })}
            maxLength={60}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
              if (step && found.length && !e.nativeEvent.isComposing) {
                e.preventDefault();
                setIndex((chosen + step + found.length) % found.length);
              } else if (isEnter(e) && chosen >= 0) {
                e.preventDefault();
                close();
                follow(found[chosen].path);
              }
            }}
          />
        </label>
      )}
      {found.length > 0 && (
        <ul ref={list} id="picker-items" role="listbox" aria-label={kind}>
          {found.map((i, n) => [
            // Each kind under its name, so that it is told what each is.
            i.group && i.group !== 'own' && i.group !== found[n - 1]?.group && (
              <li key={`group-${i.group}`} role="presentation" className="picker-group" aria-hidden>
                {i.group === 'star' ? tr("즐겨찾기") : i.group === 'closed' ? tr("종료된 보드") : KINDS[i.group].kind()}
              </li>
            ),
            <li key={i.id} role="presentation" data-closed={i.isClosed || undefined}>
              <a
                {...linkTo(i.path, close)}
                id={`picker-${i.id}`}
                role="option"
                tabIndex={-1}
                aria-selected={n === chosen}
                title={i.name}
                aria-current={i.id === openId ? 'page' : undefined}
                data-process={i.isProcess || undefined}
                onMouseMove={() => n !== chosen && setIndex(n)}
              >
                {i.Icon && <i.Icon size={16} aria-label={i.kind} />}
                <span className="picker-item"><b><span>{i.name}</span>{i.reach === 'private' ? <PrivateMark /> : i.reach === 'public' && <PublicMark />}</b> <small>{i.about.filter(Boolean).join(' · ')}</small></span>
                <Tick on={i.id === openId} />
              </a>
              {i.isStarred !== undefined && props.onStar && (
                <button
                  type="button"
                  className="picker-star"
                  aria-pressed={i.isStarred}
                  aria-label={i.isStarred ? tr("{0}: 즐겨찾기에서 빼기", { 0: i.name }) : tr("{0}: 즐겨찾기에 넣기", { 0: i.name })}
                  title={i.isStarred ? tr("즐겨찾기에서 빼기") : tr("즐겨찾기에 넣기")}
                  onMouseDown={(e) => e.preventDefault()} // the search keeps the focus
                  onClick={() => props.onStar!(i)}
                >
                  <Star size={14} fill={i.isStarred ? 'currentColor' : 'none'} />
                </button>
              )}
            </li>,
          ])}
        </ul>
      )}
      {items.length > 0 && !found.length && <p className="menu-note">‘{text.trim()}{tr("’에 맞는 ")}{kind}{tr("가 없습니다.")}</p>}
      {(props.onCreate || props.processPath) && (
        <div className="picker-new">
          {props.onCreate && (adding ? (
            <NameForm label={adding === 'docs' ? tr("문서 보드 이름") : tr("칸반 보드 이름")} onSubmit={(name) => props.onCreate!(name, adding).then(close)} onCancel={() => setAdding(null)} />
          ) : (
            <>
              <button onClick={() => setAdding('tasks')} aria-label={KINDS.tasks.make()}><NewOf group="tasks" /></button>
              <button onClick={() => setAdding('docs')} aria-label={KINDS.docs.make()} data-docs><NewOf group="docs" /></button>
            </>
          ))}
          {props.processPath && <a {...linkTo(props.processPath, close)} aria-label={KINDS.process.make()} data-process><NewOf group="process" /></a>}
        </div>
      )}
    </>
  );
}

export function NameForm(props: { label: string; placeholder?: string; button?: string; autoFocus?: boolean; onSubmit: (name: string) => Promise<void>; onCancel?: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    await props.onSubmit(name.trim()).catch(() => setBusy(false)); // the error is already shown as a toast
  };
  return (
    <form className="name-form" onSubmit={submit}>
      <input
        autoFocus={props.autoFocus ?? true}
        aria-label={props.label}
        placeholder={props.placeholder ?? props.label}
        maxLength={60}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && props.onCancel?.()}
        onBlur={() => !name.trim() && props.onCancel?.()}
      />
      {props.button && <button className="button primary" disabled={busy}>{props.button}</button>}
    </form>
  );
}
