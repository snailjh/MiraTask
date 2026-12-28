import { TranslatedTitle } from './ContentTranslation.tsx';
import { getLanguage, t as tr, messages } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { CalendarDays, Lock, MessagesSquare, RotateCw, Sparkles, SquareKanban, Workflow } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { calendarGuidanceLines, calendarWindow, hasCalendarFacts, splitPersonalSummary, withCalendar } from '../../shared/calendarSummary.ts';
import { splitNames } from '../../shared/mentions.ts';
import { waitText } from './format.ts';
import type { BoardDetail, Card, Column, Notice, User } from '../../shared/types.ts';
import { api, useBoards, useCardNotes, useNotices } from './api.ts';
import { columnName, daysUntil, formatDay, formatDue, formatTime, unfinishedBefore } from './format.ts';
import { BoardTalk, BoardTalkForm, TALK_PART, useBoardChat } from './BoardChat.tsx';
import { NoticeList } from './Notices.tsx';
import { kindOf } from './Pickers.tsx';
import { Rail, type RailItem } from './Rail.tsx';
import { cardPath, linkTo } from './router.ts';
import { useSummary, type Task } from './summary.ts';
import type { SummaryKind } from '../../shared/summary.ts';
import { withoutNoOne, withTitle } from './summaryText.ts';
import { AssigneeMark, LabelChip, PersonName, PriorityIcon } from './ui.tsx';
import { miraFace } from './livenote/mira.ts';
import { MARKS, overviewFacts, planOverview, SHOWN, type Place } from './overviewFacts.ts';

/** What is written in some cards. `isReady` turns true when the AI can be asked: without the content, the titles have to do. */
export function useNotes(cards: { id: number }[]) {
  const ids = cards.map((c) => c.id);
  const { data, error, isPlaceholderData } = useCardNotes(ids);
  return { notes: data ?? [], isReady: !ids.length || !!error || (!!data && !isPlaceholderData) };
}

const ASKED_PART: RailItem = messages({ id: 'asked', name: '커뮤니케이션', Icon: MessagesSquare });

/** All of them, as some may no longer be among the new notices at the top. */
function Asked({ asked, me }: { asked: Notice[]; me: User }) {
  if (!asked.length) return null;
  return (
    <section data-section="asked" aria-label={tr("커뮤니케이션")}>
      <h3><MessagesSquare size={16} />{tr("커뮤니케이션 ")}<span className="count">{asked.length}</span></h3>
      <NoticeList notices={asked} me={me} />
    </section>
  );
}

/** Beside the board while no card is open: what to look at next. */
export function Overview({ data, users, me }: { data: BoardDetail; users: User[]; me: User }) {
  const aiEnabled = useAiEnabled('summaries');
  const chatEnabled = useAiEnabled('chat');
  const { board, cards } = data;
  const boards = useBoards().data ?? [];
  const isPersonal = boards.some((item) => item.id === board.id && item.isPersonal);
  const calendar = useQuery({
    queryKey: ['calendar-summary', board.id],
    queryFn: () => api<{ facts: string }>('GET', '/boards/' + board.id + '/calendar-summary'),
    enabled: aiEnabled && isPersonal,
    refetchInterval: 60_000,
  });
  const plan = planOverview(data, boards, useNotices().data ?? [], me);
  const { asked, groups, columnsFor, unstartedOf } = plan;
  const { notes, isReady } = useNotes(plan.toRead);
  const { facts, known } = overviewFacts(plan, notes, users);

  const title = aiEnabled ? (isPersonal ? tr("내 작업 요약") : board.name + tr(" 요약")) : (isPersonal ? tr("내 작업") : board.name + tr(" 작업 현황"));
  const combined = isPersonal ? calendar.data ? withCalendar(facts, calendar.data.facts) : null : facts;

  const row = (card: Card) => (
    <WorkRow
      key={card.id}
      card={card}
      boardId={board.id}
      columns={columnsFor(card)}
      before={unfinishedBefore(card, data)}
      unstarted={unstartedOf(card)}
      parentTitle={cards.find((c) => c.id === card.parentId)?.title}
      users={users}
    />
  );

  const area = useRef<HTMLDivElement>(null);
  const parts: RailItem[] = groups.filter((g) => g.cards.length).map((g) => ({ id: g.name, name: tr(g.name), Icon: MARKS[g.mark], count: g.cards.length }));
  if (asked.length) parts.unshift({ ...ASKED_PART, count: asked.length });
  if (chatEnabled) parts.push(TALK_PART);
  const chat = useBoardChat(board.id);

  return (
    <>
      <Rail items={parts} area={area} />
      <section className="overview" aria-label={title}>
        <header className="panel-header"><h2>{aiEnabled ? <Sparkles size={18} /> : <SquareKanban size={18} />}{title}</h2></header>

        <div className="panel-body" ref={area}>
          {(isPersonal || !!facts) && <Summary boardId={board.id} kind={isPersonal ? 'personal' : 'board'} facts={isReady ? combined : null} me={me} users={users} cards={known} name={title} />}
          {aiEnabled && isPersonal && calendar.error && <p className="form-error" role="alert">{tr("개인 일정을 불러오지 못했습니다. ")}<button className="link" onClick={() => void calendar.refetch()}>{tr("다시 시도")}</button></p>}

          <Asked asked={asked} me={me} />
          {groups.map(({ name, mark, cards: found }) => {
            const Icon = MARKS[mark];
            return found.length > 0 && (
              <section key={name} data-section={name} aria-label={tr(name)}>
                <h3><Icon size={16} />{tr(name)} <span className="count">{found.length}</span></h3>
                <Rows>{found.map(row)}</Rows>
              </section>
            );
          })}

          {!facts && !asked.length && (
            <p className="muted">{tr("남은 작업이 없습니다. 할 일과 나에게 온 말이 여기에 모입니다. ")}</p>
          )}
          <BoardTalk chat={chat} data={data} cards={known} users={users} />
        </div>
        <BoardTalkForm chat={chat} />
      </section>
    </>
  );
}

/** A card in a list, with what there is to know about it. `children` stand below its title. */
export function WorkRow(props: {
  card: Card;
  /** The board beside which it opens. */
  boardId: number;
  columns: Column[];
  /** The earlier steps that are not done. */
  before: { number: number; title: string }[];
  unstarted: number | null;
  parentTitle?: string;
  users: User[];
  children?: ReactNode;
}) {
  const { card, before, unstarted } = props;
  const days = card.dueDate ? daysUntil(card.dueDate) : null;
  const column = props.columns.find((c) => c.id === card.columnId);
  const isDone = !!column?.isDone;
  const parentTitle = card.from?.parentTitle ?? props.parentTitle;
  const assignee = props.users.find((u) => u.id === card.assigneeId);
  return (
    <li>
      <a {...linkTo(cardPath(props.boardId, card.number, card.from?.boardId))} data-process={!!card.process || undefined} data-waiting={before.length > 0 || undefined}>
        {column && <LabelChip label={{ ...column, name: columnName(column.name) }} />}
        <span className="work-title">
          <span className="card-key">#{card.number}</span> <TranslatedTitle id={card.id} source={card.title} />
          {parentTitle && <small> ↑ {parentTitle}</small>}
          {before.length > 0 && <span className="waiting-mark" title={waitText(before)}><Lock size={12} />{tr(" 대기")}</span>}
          {!!unstarted && <span className="late-mark" title={tr("앞 단계가 끝났는데 아직 시작하지 않았습니다")}>{tr("시작 예정일 ")}{unstarted}{tr("일 지남")}</span>}
          {card.process && <><br /><span className="card-process"><Workflow size={12} /> {card.from?.boardName} {card.process.step}/{card.process.total}{tr("단계")}</span></>}
          {card.from && !card.process && <><br /><span className="card-process is-single"><SquareKanban size={12} /> {card.from.boardName}</span></>}
          {props.children}
        </span>
        {card.dueDate && (
          <span className="my-due" data-days={isDone || days! > 0 ? 'later' : days === 0 ? 'today' : 'overdue'}>
            <CalendarDays size={12} /> {formatDue(card.dueDate)}
          </span>
        )}
        <PriorityIcon priority={card.priority} isDone={isDone} />
        <AssigneeMark user={assignee} size={22} isDone={isDone} />
      </a>
    </li>
  );
}

export function Rows({ children }: { children: ReactNode[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ul className="work-list">{open ? children : children.slice(0, SHOWN)}</ul>
      {!open && children.length > SHOWN && <button className="quiet" onClick={() => setOpen(true)}>{children.length - SHOWN}{tr("개 더 보기")}</button>}
    </>
  );
}

/** The opening words come first, then the cards that nobody does, the boards, and what was left to others. */
const rankOf = (placeId: number) => (placeId === 0 ? 0 : placeId === -2 ? 1 : placeId > 0 ? 2 : 3);

export interface Known {
  id: number;
  number: number;
  title: string;
  path: string;
  hasAssignee: boolean;
  place?: Place;
}
interface Line {
  text: string;
  isItem: boolean;
  card?: Known;
}

function EnabledSummary(props: {
  boardId: number;
  kind: SummaryKind;
  facts: string | null;
  me: User;
  users: User[];
  /** The cards that the text may be about. */
  cards: Known[];
  /** When it is something else than a summary: what it is called, and how the AI is asked for it. */
  name?: string;
  task?: Task;
}) {
  const { boardId, kind, facts, me, users, cards, name = tr("AI 요약") } = props;
  const { text, isLoading, isWriting, isAgain, isStale, error, writtenAt, isChanged, every, canWrite, write, stop } = useSummary(boardId, kind, facts, me.name);
  const words = props.task
    ? { first: tr("{0} 쓰기", { 0: name }), again: tr("다시 쓰기"), old: tr("새로 쓰지 못했습니다"), none: tr("{0}를 쓰지 못했습니다.", { 0: name }), empty: tr("아직 {0}를 쓰지 않았습니다.", { 0: name }), done: tr("씀") }
    : { first: tr("요약하기"), again: tr("다시 요약"), old: tr("새로 요약하지 못했습니다"), none: tr("AI 요약을 만들지 못했습니다."), empty: tr("아직 AI 요약이 없습니다."), done: tr("요약") };
  const face = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = miraFace({ expression: isWriting ? 'thinking' : error ? 'conflict' : 'idle' });
    face.current!.replaceChildren(el);
  }, [isWriting, !!error]);

  // What stands below keeps its place while the text is written anew.
  const box = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    if (!isWriting) height.current = box.current!.offsetHeight;
  });

  // Card numbers in the answer lead to the cards. On another board the same number is another card, which the title tells apart.
  // Processes made from one template share even the titles: then the board that the line names decides, or else the order.
  const cardsAt = (parts: string[], i: number) => {
    const found = i % 2 ? cards.filter((c) => c.number === Number(parts[i].slice(1))) : [];
    return found.length > 1 ? found.filter((c) => parts[i + 1].trim().startsWith(c.title)) : found;
  };
  const linked = ({ text, card: own }: Line) => text.split(/(#\d+)/).map((part, i, all) => {
    const found = cardsAt(all, i);
    const card = i === 1 && own ? own : found.find((c) => c.place?.id === own?.place?.id) ?? found[0];
    if (card) return <a key={i} {...linkTo(card.path)}>{part}</a>;
    // A name in the title of the card is part of the title.
    const title = i === 2 && own && part.startsWith(` ${own.title}`) ? ` ${own.title}` : '';
    return <Fragment key={i}>{title}{splitNames(part.slice(title.length), users).map((p, j) => (typeof p === 'string' ? p : <PersonName key={j} user={p} />))}</Fragment>;
  });

  // The app puts the lines under the names of their boards itself, as a small model does not always keep them apart.
  const groups = new Map<number, { place?: Place; lines: Line[] }>([[0, { lines: [] }]]);
  const names = new Set(cards.map((c) => c.place?.name));
  const used = new Set<Known>();
  let at = 0;
  let newest: Line | undefined;
  const personal = kind === 'personal' ? splitPersonalSummary(text) : { calendar: '', work: text };
  for (const line of personal.work.split('\n')) {
    const item = line.replace(/^\s*[-*•]\s+/, '');
    // Nor the names of the groups that it was told the cards in.
    if (!item.trim() || /^【[^】]*】$/.test(item.trim()) || names.has(item.replace(/\(\d+개\)|[[\]:#]/g, '').trim())) continue;
    const isItem = item !== line || /^#\d/.test(line);
    const number = /^\s*#(\d+)/.exec(item)?.[1];
    const found = cards.filter((c) => c.number === Number(number));
    const head = item.slice(0, item.indexOf(':') + 1 || undefined);
    // By the title, or else the board that the line names, as a small model now and then writes that in the place of the title.
    const card = [(c: Known) => head.includes(c.title), (c: Known) => !!c.place && head.includes(c.place.name), (c: Known) => !used.has(c), () => true].reduce<Known | undefined>((got, fits) => got ?? found.find(fits), undefined);
    if (card) used.add(card);
    const told = card ? withTitle(item, card.number, card.title) : item;
    const said = card?.hasAssignee ? withoutNoOne(told, card.title) : told;
    if (!said) continue;
    const place = card?.place;
    if (place) {
      at = place.id;
      if (!groups.has(at)) groups.set(at, { place, lines: [] });
    }
    newest = { text: said, isItem, card };
    groups.get(at)!.lines.push(newest);
  }
  const caret = isWriting && !isStale && <span className="caret" role="status" aria-label={tr("쓰는 중")} />;
  return (
    <section className="ai-summary" data-section="ai" aria-label={name} aria-busy={isWriting} data-stale={isStale || undefined}>
      <span ref={face} />
      <div ref={box} style={isAgain ? { minHeight: height.current } : undefined}>
        {personal.calendar && facts && hasCalendarFacts(facts) && <div className="calendar-guidance">
          <h4 className="summary-section-title"><CalendarDays size={14} />{tr("개인 일정")}</h4>
          {calendarGuidanceLines(personal.calendar, calendarWindow()).map((line, i) => <Fragment key={i}>
            {line.date && <p className="calendar-guidance-date">{/^\d{4}-\d{2}-\d{2}$/.test(line.date) ? formatDay(line.date) : line.date}</p>}
            {line.text && <p className="calendar-guidance-event">{line.text}</p>}
          </Fragment>)}
        </div>}
        {kind === 'personal' && personal.calendar && personal.work && facts && hasCalendarFacts(facts) && <h4 className="summary-section-title"><SquareKanban size={14} />{tr("작업 요약")}</h4>}
        {text ? (
          [...groups].toSorted(([a], [b]) => rankOf(a) - rankOf(b)).map(([id, { place, lines }]) => {
            const Icon = (place?.mark && MARKS[place.mark]) ?? kindOf({ isProcess: !!place?.isProcess, isPersonal: !!place?.isPersonal }).Icon;
            return (
              <Fragment key={id}>
                {place && <h4 data-process={place.isProcess || undefined}><Icon size={14} /> {place.id < 0 ? tr(place.name) : place.name}</h4>}
                {lines.map((line, i) => <p key={i} className={line.isItem ? 'summary-item' : undefined}>{linked(line)}{line === newest && caret}</p>)}
              </Fragment>
            );
          })
        ) : caret ? <p>{caret}</p> : error ? <p className="muted">{words.none} {error}</p> : !isLoading && <p className="muted">{words.empty}</p>}
        {isWriting ? (
          <button className="link" onClick={stop}>{tr("멈추기")}</button>
        ) : !isLoading && (
          <p className="summary-foot">
            <button className="link" onClick={write} disabled={!canWrite}>
              {text ? <RotateCw size={12} /> : <Sparkles size={12} />} {!text ? (error ? tr("다시 시도") : words.first) : error ? tr("{0} · 다시 시도", { 0: words.old }) : words.again}
            </button>
            {text && writtenAt && <span title={new Date(writtenAt).toLocaleString(getLanguage())}>{formatTime(writtenAt)} {words.done}</span>}
            {text && isChanged && <span>{tr("그 뒤로 바뀐 내용이 있습니다")}</span>}
            {every !== 0 && <span>{every < 0
              ? words.done === '요약' ? tr("열 때마다 새로 요약합니다") : tr("열 때마다 새로 씁니다")
              : words.done === '요약' ? tr("{0}시간마다 새로 요약합니다", { 0: every }) : tr("{0}시간마다 새로 씁니다", { 0: every })}</span>}
          </p>
        )}
      </div>
    </section>
  );
}

export function Summary(props: Parameters<typeof EnabledSummary>[0]) {
  const enabled = useAiEnabled('summaries');
  return enabled ? <EnabledSummary {...props} /> : null;
}
