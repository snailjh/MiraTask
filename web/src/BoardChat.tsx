import { t as tr, messages } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, Check, ChevronDown, type LucideIcon, MessageCircleQuestionMark, MessageSquarePlus, SquarePlus } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { Turn } from '../../shared/aiText.ts';
import { splitNames } from '../../shared/mentions.ts';
import { clean } from '../../shared/summaryText.ts';
import { withSymbols } from '../../shared/symbols.ts';
import { plainText, toRichText } from '../../shared/richText.ts';
import type { BoardDetail, Card, Column, Given, User } from '../../shared/types.ts';
import { answerTitle } from './answerTitle.ts';
import { api, useAiEnabled, queryClient, refreshAfterChange, useCard } from './api.ts';
import { columnName, daysUntil, formatDue } from './format.ts';
import { askAi } from './livenote/client.ts';
import type { Known } from './Overview.tsx';
import { TalkForm } from './ProcessChat.tsx';
import type { RailItem } from './Rail.tsx';
import { cardPath, linkTo } from './router.ts';
import { AssigneeMark, LabelChip, PersonName, PriorityIcon, toast } from './ui.tsx';


export const TALK_PART: RailItem = messages({ id: 'talk', name: 'AI에게 묻기', Icon: MessageCircleQuestionMark });
const BOARD_EXAMPLES = messages(['마감이 지난 일은?', '지금 진행 중인 일을 정리해 줘', '담당자가 없는 카드는?']);
const DOCS_EXAMPLES = messages(['설치 방법이 적힌 문서는?', '최근에 고친 문서를 알려 줘', '업무 절차를 순서대로 정리해 줘']);
/** Turns that the AI is told again, besides the question. */
const KEPT = 6;
/** Turns that are kept, as the server keeps no more. */
const KEPT_TURNS = 100;

/** Questions about one board, which the AI answers from its cards alone. */
export const useBoardChat = (boardId: number) => useChat(`/boards/${boardId}/chat`);

/** `path`: where the conversation is kept, and where the AI is asked. */
function useChat(path: string) {
  const aiEnabled = useAiEnabled('chat');
  const enabledRef = useRef(aiEnabled);
  enabledRef.current = aiEnabled;
  const key = ['chat', path];
  const kept = useQuery({ enabled: aiEnabled, queryKey: key, queryFn: () => api<{ turns: Turn[] }>('GET', path), staleTime: Infinity });
  const turns = kept.data?.turns ?? [];
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    setError(null);
    return () => {
      running.current?.abort();
      running.current = null;
      setDraft(null);
    };
  }, [path, aiEnabled]);

  /** Kept on the server, so that the conversation is there after a reload, and on another computer. */
  const keep = (next: Turn[]) => {
    if (!enabledRef.current) return;
    queryClient.setQueryData(key, { turns: next });
    api('PUT', path, { turns: next.slice(-KEPT_TURNS) }).catch(() => setError(tr("대화를 저장하지 못했습니다. 새로 고치면 사라집니다.")));
  };
  const add = (turn: Turn) => keep([...(queryClient.getQueryData<{ turns: Turn[] }>(key)?.turns ?? []), turn]);

  const send = async (question: string) => {
    if (!aiEnabled || running.current || kept.isPending) return;
    const before = turns;
    const stop = new AbortController();
    running.current = stop;
    setError(null);
    add({ role: 'me', text: question, at: new Date().toISOString() });
    setDraft('');
    let text = '';
    try {
      await askAi(
        { question, turns: before.slice(-KEPT) },
        { thought: () => {}, text: (part) => { text += part; setDraft(clean(text)); }, cut: () => {} },
        stop.signal,
        `/api${path}`,
      );
      if (!clean(text)) throw new Error(tr("AI의 답이 비어 있습니다. 다시 물어봐 주세요."));
      add({ role: 'ai', text: clean(text), at: new Date().toISOString() });
    } catch (e) {
      if (stop.signal.aborted) {
        if (clean(text) && running.current === stop) add({ role: 'ai', text: `${clean(text)} …`, at: new Date().toISOString() });
      } else setError((e as Error).message);
    } finally {
      if (running.current === stop) running.current = null;
      setDraft(null);
    }
  };

  return {
    turns,
    draft,
    error,
    isBusy: draft !== null,
    /** Whether the kept conversation is there: what is asked before would be lost. */
    isReady: !kept.isPending,
    send: (q: string) => void send(q),
    stop: () => running.current?.abort(),
    /** Forgets the conversation, and what is being written. */
    startOver: () => {
      running.current?.abort();
      running.current = null;
      setDraft(null);
      setError(null);
      keep([]);
    },
  };
}
export type BoardChat = ReturnType<typeof useChat>;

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

/** The conversation, last in the summary, just above where one writes. */
function EnabledBoardTalk({ chat, data, cards, users }: { chat: BoardChat; data: BoardDetail; cards: Known[]; users: User[] }) {
  const isDocs = data.board.kind === 'docs';
  const keeps: Keep[] = [{
    name: isDocs ? tr("새 페이지로") : tr("새 카드로"),
    Icon: SquarePlus,
    save: async (question, answer) => {
      const made = await make(data, { title: answerTitle(question, answer), description: toRichText(asKept(question, answer), []) });
      return { text: isDocs ? tr("새 페이지로 남겼습니다.") : tr("#{0} 카드로 남겼습니다.", { 0: made.number }), path: cardPath(data.board.id, made.number) };
    },
  }];
  return isDocs
    ? <Talk chat={chat} data={data} cards={cards} users={users} keeps={keeps} intro={tr("이 보드의 문서에서만 찾아 답합니다. 페이지 제목이나 내용의 낱말을 넣으면 더 정확합니다.")} examples={DOCS_EXAMPLES} />
    : <Talk chat={chat} data={data} cards={cards} users={users} keeps={keeps} intro={tr("이 보드의 카드에서만 찾아 답합니다. 카드 번호나 사람 이름, 내용의 낱말을 넣으면 더 정확합니다.")} examples={BOARD_EXAMPLES} />;
}

function Talk({ chat, data, cards, users, keeps, intro, examples }: { chat: BoardChat; data: BoardDetail; cards: Known[]; users: User[]; keeps: Keep[]; intro: string; examples: string[] }) {
  const { turns, draft, error, isBusy } = chat;
  const end = useRef<HTMLDivElement>(null);
  // What is being said is brought into sight, up to the end of the answer. A conversation that is loaded, or coming
  // back to the summary, starts at its top.
  const isTalking = useRef(false);
  useEffect(() => {
    if (draft === null && !isTalking.current) return;
    isTalking.current = draft !== null;
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length, draft]);

  return (
    <section data-section="talk" className="talk board-talk" aria-label={tr("AI에게 묻기")} aria-live="polite">
      <h3><MessageCircleQuestionMark size={16} />{tr("AI에게 묻기")}</h3>
      {!turns.length && chat.isReady && (
        <>
          <p className="muted">{intro}</p>
          <div className="talk-examples">
            {examples.map((e) => <button key={e} className="button small" disabled={isBusy} onClick={() => chat.send(e)}>{e}</button>)}
          </div>
        </>
      )}
      {turns.map((t, i) => (t.role === 'ai' ? <Answer key={i} text={t.text} question={turns[i - 1]?.role === 'me' ? turns[i - 1].text : ''} keeps={keeps} data={data} cards={cards} users={users} /> : <p key={i} className="turn" data-role="me">{t.text}</p>))}
      {isBusy && (
        <p className="turn" data-role="ai" aria-busy="true">
          {draft && <Linked text={draft} cards={cards} users={users} />}
          <span className="caret" role="status" aria-label={tr("쓰는 중")} />
          {' '}<button className="link" onClick={chat.stop}>{tr("멈추기")}</button>
        </p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div ref={end} />
    </section>
  );
}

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

/** Where one writes to the AI, at the foot of the summary. */
const EnabledBoardTalkForm = ({ chat, placeholder = tr("이 보드에 대해 AI에게 묻기. 예: 박준호님이 맡은 일 중 이번 주 마감은?") }: { chat: BoardChat; placeholder?: string }) => (
  <div className="board-talk-form">
    <TalkForm chat={chat} placeholder={placeholder}>
      <button type="button" className="quiet new-talk" title={tr("지금 대화를 지우고 새로 시작")} disabled={!chat.turns.length && !chat.isBusy} onClick={chat.startOver}>
        <MessageSquarePlus size={16} />{tr(" 새 대화")}</button>
    </TalkForm>
  </div>
);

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

export function BoardTalk(props: Parameters<typeof EnabledBoardTalk>[0]) {
  const enabled = useAiEnabled('chat');
  return enabled ? <EnabledBoardTalk {...props} /> : null;
}

export function BoardTalkForm(props: Parameters<typeof EnabledBoardTalkForm>[0]) {
  const enabled = useAiEnabled('chat');
  return enabled ? <EnabledBoardTalkForm {...props} /> : null;
}
