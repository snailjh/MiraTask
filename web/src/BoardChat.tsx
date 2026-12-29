import { t as tr } from './i18n.ts';
import { ArrowRight, CalendarDays, Check, ChevronDown, type LucideIcon, SquarePlus } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { splitNames } from '../../shared/mentions.ts';
import { withSymbols } from '../../shared/symbols.ts';
import { plainText, toRichText } from '../../shared/richText.ts';
import type { BoardDetail, Card, Column, Given, User } from '../../shared/types.ts';
import { answerTitle } from './answerTitle.ts';
import { api, refreshAfterChange, useBoard, useCard, useUsers } from './api.ts';
import { columnName, daysUntil, formatDue } from './format.ts';
import type { Known } from './Overview.tsx';
import { cardPath, linkTo } from './router.ts';
import { AssigneeMark, LabelChip, PersonName, PriorityIcon, toast } from './ui.tsx';

/** Somewhere an answer can be kept, so that what the AI found is not only in the conversation. */
interface Keep {
  name: string;
  Icon: LucideIcon;
  /** Returns where it was kept, to be told. */
  save: (question: string, answer: string) => Promise<{ text: string; path?: string }>;
}

/** What the AI said, to be kept: marked as said by it, with what it was asked. */
const asKept = (question: string, answer: string) => tr("{0}\n\n— AI에게 묻기에서 남긴 답입니다. 물은 것: {1}", { 0: answer.replace(/ …$/, ''), 1: question });

const make = async (board: BoardDetail, body: { title: string; description: unknown; parentId?: number }) => {
  try {
    return await api<{ id: number; number: number }>('POST', `/boards/${board.board.id}/cards`, { ...body, columnId: board.columns[0].id });
  } finally {
    void refreshAfterChange();
  }
};

/**
 * An answer of Mira about the work on a board (MiraChat.tsx): what it says, the cards it names to unfold under it,
 * and a new card or page to keep it in, where one may write there.
 */
export function WorkAnswer({ text, question, boardId }: { text: string; question: string; boardId: number }) {
  const data = useBoard(boardId).data;
  const users = useUsers().data ?? [];
  if (!data) return <p className="turn" data-role="ai">{withSymbols(text)}</p>;
  const isDocs = data.board.kind === 'docs';
  const keeps: Keep[] = data.canWork ? [{
    name: isDocs ? tr("새 페이지로") : tr("새 카드로"),
    Icon: SquarePlus,
    save: async (question, answer) => {
      const made = await make(data, { title: answerTitle(question, answer), description: toRichText(asKept(question, answer), []) });
      return { text: isDocs ? tr("새 페이지로 남겼습니다.") : tr("#{0} 카드로 남겼습니다.", { 0: made.number }), path: cardPath(data.board.id, made.number) };
    },
  }] : [];
  return <Answer text={text} question={question} keeps={keeps} data={data} cards={knownOf(data)} users={users} />;
}

/** An answer about the work on a board while it is written, its card numbers already leading to them. */
export function WorkDraft({ text, boardId }: { text: string; boardId: number }) {
  const data = useBoard(boardId).data;
  const users = useUsers().data ?? [];
  return data ? <Linked text={text} cards={knownOf(data)} users={users} /> : <>{withSymbols(text)}</>;
}

/** The cards of a board as an answer names them: by their numbers, each leading to it beside the board. */
const knownOf = (data: BoardDetail): Known[] => data.cards.map((c) => ({ id: c.id, number: c.number, title: c.title, path: cardPath(data.board.id, c.number), hasAssignee: c.assigneeId !== null }));

/** The cards that a text names, in order, each once. */
function cardsIn(text: string, cards: Known[]): Known[] {
  const parts = text.split(/(#\d+)/);
  const found = parts.flatMap((part, i) => {
    const card = i % 2 ? cardAt(parts, i, cards) : undefined;
    return card ? [card] : [];
  });
  return [...new Set(found)];
}

const cardAt = (parts: string[], i: number, cards: Known[]) => {
  const found = cards.filter((c) => c.number === Number(parts[i].slice(1)));
  return found.find((c) => parts[i + 1]?.trimStart().startsWith(c.title)) ?? found[0];
};

/**
 * An answer of the AI, and below it the cards that it names. Each opens there, under the answer, so that the
 * conversation stays in sight; the number of a card in the text does the same.
 */
function Answer({ text, question, keeps, data, cards, users }: { text: string; question: string; keeps: Keep[]; data: BoardDetail; cards: Known[]; users: User[] }) {
  const named = cardsIn(text, cards);
  const [open, setOpen] = useState<number | null>(null);
  // What was kept where, so that it is not kept twice by a second press.
  const [saved, setSaved] = useState<Record<string, 'saving' | 'saved'>>({});
  const save = async ({ name, save }: Keep) => {
    setSaved((s) => ({ ...s, [name]: 'saving' }));
    try {
      const done = await save(question, text);
      setSaved((s) => ({ ...s, [name]: 'saved' }));
      toast(done.text, done.path);
    } catch (e) {
      setSaved(({ [name]: _, ...s }) => s);
      toast((e as Error).message);
    }
  };
  const toggle = (card: Known) => setOpen((id) => (id === card.id ? null : card.id));
  return (
    <div className="answer">
      <p className="turn" data-role="ai"><Linked text={text} cards={cards} users={users} onCard={toggle} /></p>
      {named.length > 0 && (
        <div className="answer-cards">
          {named.map((c) => (
            <button key={c.id} className="answer-card" aria-expanded={open === c.id} onClick={() => toggle(c)}>
              <ChevronDown size={14} /> <span className="card-key">#{c.number}</span> {c.title}
            </button>
          ))}
        </div>
      )}
      {named.map((c) => <CardPeek key={c.id} card={c} data={data} users={users} isOpen={open === c.id} />)}
      {keeps.length > 0 && (
        <div className="answer-keep" role="group" aria-label={tr("답을 남기기")}>
          {keeps.map((k) => (
            <button key={k.name} className="link" disabled={!!saved[k.name]} onClick={() => void save(k)}>
              {saved[k.name] === 'saved' ? <Check size={12} /> : <k.Icon size={12} />} {saved[k.name] === 'saved' ? tr("{0} 남김", { 0: k.name }) : tr("{0} 남기기", { 0: k.name })}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const PEEK_BODY = 700;

/** What a card says, unfolding under an answer. Read only once it is first opened. */
function CardPeek({ card, data, users, isOpen }: { card: Known; data: BoardDetail; users: User[]; isOpen: boolean }) {
  const [wasOpen, setWasOpen] = useState(isOpen);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    setWasOpen(true);
    const timer = setTimeout(() => box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 320);
    return () => clearTimeout(timer);
  }, [isOpen]);
  return (
    <div ref={box} className="peek" data-open={isOpen || undefined} aria-hidden={!isOpen} inert={!isOpen}>
      <div>{wasOpen && <PeekBody card={card} data={data} users={users} />}</div>
    </div>
  );
}

function PeekBody({ card, data, users }: { card: Known; data: BoardDetail; users: User[] }) {
  const { data: detail, error } = useCard(card.id);
  const shown: Card | Given | undefined = [...data.cards, ...(data.given ?? [])].find((c) => c.id === card.id);
  const columnsOf = (c: Card | Given): Column[] => ('columns' in c ? c.columns : data.columns);
  const columns = shown ? columnsOf(shown) : data.columns;
  const column = shown && columns.find((k) => k.id === shown.columnId);
  const isDone = !!column?.isDone;
  const body = plainText(detail?.description ?? null).trim();
  const nameOf = (id: number) => users.find((u) => u.id === id)?.name ?? tr("알 수 없음");
  return (
    <article className="peek-card" aria-label={`#${card.number} ${card.title}`}>
      <header>
        {column && <LabelChip label={{ ...column, name: columnName(column.name) }} />}
        <b><span className="card-key">#{card.number}</span> {card.title}</b>
        {shown?.dueDate && <span className="my-due" data-days={isDone || daysUntil(shown.dueDate) > 0 ? 'later' : daysUntil(shown.dueDate) === 0 ? 'today' : 'overdue'}><CalendarDays size={12} /> {formatDue(shown.dueDate)}</span>}
        {shown && <PriorityIcon priority={shown.priority} isDone={isDone} />}
        {shown && <AssigneeMark user={users.find((u) => u.id === shown.assigneeId)} size={22} isDone={isDone} />}
      </header>
      {error ? <p className="form-error">{error.message}</p> : !detail ? <p className="muted">{tr("불러오는 중…")}</p> : (
        <>
          <p className={body ? 'peek-text' : 'muted'}>{body ? withSymbols(body.length > PEEK_BODY ? `${body.slice(0, PEEK_BODY)}…` : body) : tr("본문이 없습니다.")}</p>
          {shown && shown.checkTotal > 0 && <p className="muted">{tr("체크리스트 ")}{shown.checkDone}/{shown.checkTotal}</p>}
          {detail.comments.length > 0 && (
            <ul className="peek-comments">
              {detail.comments.slice(-3).map((m) => <li key={m.id}><b>{nameOf(m.userId)}</b> {m.body.length > 200 ? `${m.body.slice(0, 200)}…` : m.body}</li>)}
            </ul>
          )}
        </>
      )}
      <a className="peek-open" {...linkTo(card.path)}>{tr("카드 열기 ")}<ArrowRight size={12} /></a>
    </article>
  );
}

/** Card numbers lead to the cards, or open them under the answer; on another board the same number is another card, which the title tells apart. */
function Linked({ text, cards, users, onCard }: { text: string; cards: Known[]; users: User[]; onCard?: (card: Known) => void }) {
  const parts = withSymbols(text).split(/(#\d+)/);
  return parts.map((part, i) => {
    const card = i % 2 ? cardAt(parts, i, cards) : undefined;
    if (card && onCard) return <button key={i} className="link card-ref" title={tr("{0} 펼쳐 보기", { 0: card.title })} onClick={() => onCard(card)}>{part}</button>;
    if (card) return <a key={i} {...linkTo(card.path)}>{part}</a>;
    return <Fragment key={i}>{splitNames(part, users).map((p, j) => (typeof p === 'string' ? p : <PersonName key={j} user={p} />))}</Fragment>;
  });
}
