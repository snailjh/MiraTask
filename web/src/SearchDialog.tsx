import { TranslatedTitle } from './ContentTranslation.tsx';
import { t as tr } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { ChevronDown, MessageSquare, Paperclip, Search, SquareKanban, X } from 'lucide-react';
import { inListOrder, kindOf } from './Pickers.tsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { searchWords, wordPattern } from '../../shared/search.ts';
import type { BoardItem, SearchHit, User } from '../../shared/types.ts';
import { useSearch, useSimilar, useUsers } from './api.ts';
import { linkTo, follow } from './router.ts';
import { Dialog, isEnter, LabelChip } from './ui.tsx';
import { columnName } from './format.ts';

const DELAY = 150;
const noFilter = { board: '', assignee: '', stage: '', due: '' };

/** Finds cards and boards by any word in them, and cards by what they are about. It slides in from the right, with its conditions beside the results. */
export function SearchDialog({ boards, me, onClose }: { boards: BoardItem[]; me: User; onClose: () => void }) {
  const aiEnabled = useAiEnabled('search');
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [filter, setFilterState] = useState(noFilter);
  const setFilter = (patch: Partial<typeof noFilter>) => {
    setFilterState({ ...filter, ...patch });
    setIndex(0);
  };
  const users = useUsers().data ?? [];
  const filters = Object.entries(filter).filter(([, value]) => value);
  const query = asked || filters.length ? String(new URLSearchParams([['q', asked], ...filters, ['today', new Date().toLocaleDateString('sv')]])) : '';
  const search = useSearch(query);
  const similar = useSimilar(asked.length > 1 ? query : '');

  useEffect(() => {
    input.current!.focus();
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text.trim()), DELAY);
    return () => clearTimeout(timer);
  }, [text]);

  const words = searchWords(asked);
  const foundBoards = words.length && !filters.length ? boards.filter((b) => words.every((w) => b.name.toLowerCase().includes(w))) : [];
  const hits = query ? (search.data ?? []) : [];
  const alike = aiEnabled && asked.length > 1 ? (Array.isArray(similar.data) ? similar.data : []).filter((s) => !hits.some((h) => h.id === s.id)) : [];
  const cards = [...hits, ...alike];
  const paths = [...foundBoards.map((b) => `/b/${b.id}`), ...cards.map((h) => `/b/${h.boardId}/${h.number}`)];
  const chosen = Math.min(index, paths.length - 1);

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  const row = (i: number) => ({
    ...linkTo(paths[i], onClose),
    id: `hit-${i}`,
    role: 'option',
    tabIndex: -1,
    'aria-selected': i === chosen,
    onMouseMove: () => setIndex(i),
  });
  const isSimilarWaiting = aiEnabled && asked.length > 1 && (similar.isPending || similar.isPlaceholderData);
  const isWaiting =
    text.trim() !== asked || search.isPlaceholderData || (!!query && search.isPending) ||
    (isSimilarWaiting && Math.max(chosen, 0) >= paths.length - alike.length); // nothing to choose yet, or only something from before

  const entered = useRef(false); // Enter came before the results did
  const open = () => {
    if (chosen < 0) return;
    onClose();
    follow(paths[chosen]);
  };
  useEffect(() => {
    if (isWaiting || !entered.current) return;
    entered.current = false;
    open();
  }, [isWaiting]);

  const choices = (label: string, key: keyof typeof noFilter, options: [string | number, ReactNode][]) => (
    <section className="filter-group">
      <h3>{label}</h3>
      <div role="radiogroup" aria-label={label}>
        {[['', tr("전체")] as [string, ReactNode], ...options].map(([value, name]) => (
          <button key={value} type="button" role="radio" aria-checked={filter[key] === String(value)} onClick={() => {
            setFilter({ [key]: String(value) });
            input.current!.focus(); // where the arrows choose among the results
          }}>
            {name}
          </button>
        ))}
      </div>
    </section>
  );

  return (
    <Dialog label={tr("검색")} className="side-panel search-dialog" onClose={onClose}>
      <label className="search-box">
        <Search size={18} />
        <input
          ref={input}
          data-autofocus
          role="combobox"
          aria-label={tr("모든 보드에서 검색")}
          aria-expanded={paths.length > 0}
          aria-controls="search-hits"
          aria-activedescendant={chosen >= 0 ? `hit-${chosen}` : undefined}
          autoComplete="off"
          placeholder={tr("단어나 뜻으로 검색, @이름으로 담당자 찾기")}
          maxLength={200}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setIndex(0);
            entered.current = false;
          }}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (step && paths.length && !e.nativeEvent.isComposing) {
              e.preventDefault();
              setIndex((chosen + step + paths.length) % paths.length);
            } else if (isEnter(e)) {
              e.preventDefault();
              if (isWaiting) entered.current = true;
              else open();
            }
          }}
        />
      </label>
      <aside className="filters" aria-label={tr("필터")}>
        <header>
          <b>{tr("필터")}</b>
          {filters.length > 0 && <button className="quiet" onClick={() => {
            setFilter(noFilter);
            input.current!.focus();
          }}>{tr("필터 해제")}</button>}
        </header>
        {choices(tr("상태"), 'stage', [['todo', tr("시작 전")], ['doing', tr("진행 중")], ['done', tr("완료")]])}
        {choices(tr("종료일"), 'due', [['overdue', tr("기한 지남")], ['week', tr("7일 이내")], ['none', tr("종료일 없음")]])}
        <FilterPick
          label={tr("담당자")}
          value={filter.assignee}
          options={[
            { value: String(me.id), name: tr("{0} (나)", { 0: me.name }) },
            ...users.filter((u) => u.id !== me.id).map((u) => ({ value: String(u.id), name: u.name })),
            { value: 'none', name: tr("담당자 미지정") },
          ]}
          onPick={(value) => {
            setFilter({ assignee: value });
            input.current!.focus();
          }}
        />
        <FilterPick
          label={tr("보드")}
          value={filter.board}
          options={inListOrder(boards).map((b) => {
            const { Icon } = kindOf(b);
            return { value: String(b.id), name: b.name, icon: <Icon size={14} /> };
          })}
          onPick={(value) => {
            setFilter({ board: value });
            input.current!.focus();
          }}
        />
      </aside>
      <div className="search-results">
        <ul id="search-hits" ref={list} role="listbox" aria-label={tr("검색 결과")}>
          {foundBoards.map((b, i) => (
            <li key={`b${b.id}`} role="presentation">
              <a {...row(i)}>
                <span className="hit-title"><SquareKanban size={16} /> <Marked text={b.name} words={words} /></span>
                <small>{tr("보드")}</small>
              </a>
            </li>
          ))}
          {hits.map((h, i) => <Hit key={h.id} hit={h} words={words} link={row(foundBoards.length + i)} />)}
          {alike.length > 0 && <li role="presentation" className="hit-group">{tr("뜻이 비슷한 카드")}</li>}
          {alike.map((h, i) => <Hit key={h.id} hit={h} words={words} link={row(foundBoards.length + hits.length + i)} />)}
        </ul>
        {search.error && query ? (
          <p className="search-note">{search.error.message}</p>
        ) : (
          query && !isWaiting && !paths.length && <p className="search-note">{asked ? tr("‘{0}’에 맞는 카드가 없습니다.", { 0: asked }) : tr("조건에 맞는 카드가 없습니다.")}</p>
        )}
        {!query && !foundBoards.length && <p className="search-note search-hint">{tr("찾을 단어를 입력하거나 왼쪽에서 조건을 고르세요.")}</p>}
        {hits.length === 30 && <p className="search-note">{tr("앞의 30개만 보여 줍니다. 단어나 조건을 더해 좁혀 보세요.")}</p>}
        {aiEnabled && asked.length > 1 && similar.data && !Array.isArray(similar.data) && (
          <p className="search-note">{similar.data.unavailable === 'model'
            ? tr("AI 서버에 임베딩 모델(bge-m3)이 없어 뜻이 비슷한 카드는 찾지 못했습니다. 관리자에게 알려 주세요.")
            : tr("AI 서버에 연결할 수 없어 뜻이 비슷한 카드는 찾지 못했습니다. AI 서버가 켜져 있는지 관리자에게 확인해 주세요.")}</p>
        )}
      </div>
    </Dialog>
  );
}

interface Option {
  value: string;
  name: string;
  icon?: ReactNode;
}

/**
 * A condition chosen from a list that grows with the team, such as people or boards: found by typing, so the
 * column of conditions stays short however many there are.
 */
function FilterPick({ label, value, options, onPick }: { label: string; value: string; options: Option[]; onPick: (value: string) => void }) {
  const [isOpen, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const picked = options.find((o) => o.value === value);
  const words = searchWords(text);
  const found = options.filter((o) => words.every((w) => o.name.normalize('NFC').toLowerCase().includes(w)));
  const chosen = Math.min(index, found.length - 1);
  const id = `filter-${label}`;
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  const close = () => {
    setOpen(false);
    setText('');
    setIndex(0);
  };
  const pick = (next: string) => {
    close();
    onPick(next);
  };

  return (
    <section className="filter-group filter-pick">
      <h3>{label}</h3>
      {isOpen ? (
        <div className="filter-find">
          <label className="search">
            <Search size={16} />
            <input
              type="search"
              autoFocus
              role="combobox"
              aria-label={tr("{0} 찾기", { 0: label })}
              aria-expanded
              aria-controls={id}
              aria-activedescendant={chosen >= 0 ? `${id}-${found[chosen].value}` : undefined}
              autoComplete="off"
              placeholder={tr("{0} 찾기", { 0: label })}
              maxLength={60}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setIndex(0);
              }}
              onBlur={(e) => !e.currentTarget.closest('.filter-find')?.contains(e.relatedTarget) && close()}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
                if (step && found.length && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  setIndex((chosen + step + found.length) % found.length);
                } else if (isEnter(e) && chosen >= 0) {
                  e.preventDefault();
                  pick(found[chosen].value);
                } else if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                  e.preventDefault(); // closes the list, not the search
                  e.stopPropagation();
                  close();
                }
              }}
            />
          </label>
          <ul id={id} ref={list} role="listbox" aria-label={label}>
            {found.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-${o.value}`}
                role="option"
                aria-selected={i === chosen}
                data-picked={o.value === value || undefined}
                onMouseMove={() => i !== chosen && setIndex(i)}
                onMouseDown={(e) => e.preventDefault()} // keeps the list open until the click
                onClick={() => pick(o.value)}
              >
                {o.icon}
                <span>{o.name}</span>
              </li>
            ))}
            {!found.length && <li className="filter-none">{tr("맞는 ")}{label}{tr("가 없습니다.")}</li>}
          </ul>
        </div>
      ) : (
        <div className="filter-field" data-active={picked ? '' : undefined}>
          <button type="button" aria-label={`${label}: ${picked?.name ?? tr("전체")}`} aria-haspopup="listbox" onClick={() => setOpen(true)}>
            {picked?.icon}
            <span>{picked?.name ?? tr("전체")}</span>
            <ChevronDown size={16} />
          </button>
          {picked && (
            <button type="button" className="filter-clear" aria-label={tr("{0} 필터 해제", { 0: label })} title={tr("해제")} onClick={() => onPick('')}>
              <X size={14} />
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Hit({ hit: h, words, link }: { hit: SearchHit; words: string[]; link: React.ComponentProps<'a'> }) {
  return (
    <li role="presentation">
      <a {...link} data-done={h.isDone || undefined}>
        <span className="hit-title"><TranslatedTitle id={h.id} source={h.title}>{text => <Marked text={text} words={words} />}</TranslatedTitle>
          {h.parentTitle && <span className="hit-parent">{h.parentTitle}</span>}
        </span>
        <small>{h.boardName} · #{h.number} <LabelChip label={{ name: columnName(h.columnName), color: h.columnColor }} /></small>
        {h.excerpt && (
          <span className="hit-excerpt">
            {h.excerpt.from === 'comment' && <MessageSquare size={12} aria-label={tr("댓글")} />}
            {h.excerpt.from === 'file' && <Paperclip size={12} aria-label={tr("첨부파일")} />}
            <Marked text={h.excerpt.text} words={words} />
          </span>
        )}
      </a>
    </li>
  );
}

function Marked({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return text;
  // Splitting on a group puts every match at an odd position.
  return text
    .split(new RegExp(`(${words.map(wordPattern).join('|')})`, 'gi'))
    .map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
