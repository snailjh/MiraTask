import { TranslatedTitle } from './ContentTranslation.tsx';
import { missionTitle } from './tutorialLocale.ts';
import { t as tr, getLanguage, subscribeLanguage } from './i18n.ts';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CalendarDays, ChevronDown, GraduationCap, ListChecks, ListTree, Lock, MessageSquare, Paperclip, SquareKanban, Workflow } from 'lucide-react';
import { memo, type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react';
import type { Card, Column, Label, User } from '../../shared/types.ts';
import { daysUntil, formatDue, stageOf, weeksUntil } from './format.ts';
import { cardPath, follow } from './router.ts';
import { useIsMission } from './Tutorial.tsx';
import { AssigneeMark, isEnter, CardLabel, PriorityIcon, SlackMark } from './ui.tsx';

/** Cards as the board shows them, and the ids that dragging knows things by. */

export const columnKey = (id: number) => `column-${id}`;
export const cardKey = (id: number) => `card-${id}`;
export const ADD_CARD = 'add-card';
export const TRASH = 'trash';
interface FaceProps {
  card: Card;
  labels: Label[];
  usersById: Map<number, User>;
  isDone: boolean;
  /** Whether an earlier step of its process is not done yet. */
  isWaiting?: boolean;
  /** Whether it is a mission of the tutorial, which tells what to do rather than being work. */
  isMission?: boolean;
}

/** How many subtasks are done. Pressing it shows or hides the list of them. */
export function SubtaskCount(props: { subtasks: Card[] | undefined; columns: Column[]; isExpanded?: boolean; onToggle?: () => void }) {
  const { subtasks, onToggle } = props;
  if (!subtasks) return null;
  const done = subtasks.filter((s) => stageOf(props.columns, s.columnId) === 'done').length;
  return (
    <button
      className="subtask-count"
      aria-label={tr("하위 작업 {0}개 중 {1}개 완료", { 0: subtasks.length, 1: done })}
      aria-expanded={!!props.isExpanded}
      disabled={!onToggle}
      onKeyDown={(e) => e.stopPropagation()} // Enter and Space would act on the card
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
    >
      <ListTree size={12} />{tr(" 하위 작업 ")}{done}/{subtasks.length} {onToggle && <ChevronDown size={12} />}
    </button>
  );
}

/** `canMove`: whether the user may move it, which only who has the card may. */
export function SortableCard({ boardId, isOpen, canMove, children, ...face }: FaceProps & { boardId: number; isOpen: boolean; canMove: boolean; children: ReactNode }) {
  const { card } = face;
  // A mission of the tutorial is read, not moved.
  const isMission = useIsMission(boardId, card.number);
  const movable = canMove && !isMission;
  const element = useRef<HTMLLIElement | null>(null);
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: card.id, disabled: !movable });
  const open = () => follow(cardPath(boardId, card.number, card.from?.boardId));

  // Opening a card halves the board, which can push that card out of sight.
  useEffect(() => {
    if (isOpen) element.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [isOpen]);

  return (
    <li
      id={cardKey(card.id)}
      ref={(el) => {
        element.current = el;
        setNodeRef(el);
      }}
      className="card"
      data-open={isOpen || undefined}
      data-process={!!card.process || undefined}
      data-waiting={face.isWaiting || undefined}
      data-mission={isMission || undefined}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      aria-current={isOpen || undefined}
      aria-roledescription={movable ? tr("이동할 수 있는 카드") : undefined}
      // A card that cannot be moved still opens: dnd-kit's "disabled" is about dragging only.
      aria-disabled={undefined}
      aria-describedby={movable ? attributes['aria-describedby'] : undefined}
      onClick={open}
      onKeyDown={(e) => {
        if (isEnter(e) && !isDragging) open();
        else listeners?.onKeyDown?.(e);
      }}
    >
      <CardFace {...face} isMission={isMission} />
      {children}
    </li>
  );
}

export function DraftCard(face: FaceProps) {
  const element = useRef<HTMLLIElement>(null);
  // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
  useEffect(() => {
    element.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, []);
  return (
    <li ref={element} className="card" data-open>
      <CardFace {...face} />
    </li>
  );
}

/** On the face of a card; the card itself shows them all. */
const SHOWN_LABELS = 2;

export const CardFace = memo(function CardFace({ card, labels, usersById, isDone, isWaiting, isMission }: FaceProps) {
  useSyncExternalStore(subscribeLanguage, getLanguage);
  const assignee = card.assigneeId == null ? undefined : usersById.get(card.assigneeId);
  const days = card.dueDate && !isDone ? daysUntil(card.dueDate) : null;
  const { from } = card;
  const place = from && [from.boardName, from.parentTitle].filter(Boolean).join(' › ');
  // In the order of the card, the first being the one that tells most what it is.
  const cardLabels = card.labelIds.map((id) => (from?.labels ?? labels).find((l) => l.id === id)).filter((l) => !!l);
  const shown = cardLabels.slice(0, SHOWN_LABELS);
  const rest = cardLabels.slice(SHOWN_LABELS);
  if (isMission)
    return (
      <>
        <p className="card-process mission-mark"><GraduationCap size={12} />{tr(" 튜토리얼")}</p>
        <p className="card-line"><span className="card-title">{missionTitle(card.title)}</span></p>
      </>
    );
  return (
    <>
      {card.process && (
        <p className="card-process" title={tr("{0}단계 중 {1}단계", { 0: card.process.total, 1: card.process.step })}>
          <Workflow size={12} /> {place && <span>{place}</span>} {card.process.step}/{card.process.total}{tr("단계 ")}</p>
      )}
      {place && !card.process && <p className="card-process is-single"><SquareKanban size={12} /> <span>{place}</span></p>}
      {cardLabels.length > 0 && (
        <div className="label-row">
          {shown.map((l) => (
            <CardLabel key={l.id} label={l} isByAi={card.aiLabelIds.includes(l.id)} />
          ))}
          {rest.length > 0 && <span className="more-labels" title={rest.map((l) => l.name).join(', ')}>+{rest.length}</span>}
        </div>
      )}
      <p className="card-line">
        {card.number > 0 && <span className="card-key">#{card.number}</span>}{' '}
        <span className="card-title">{card.title.trim() ? <TranslatedTitle id={card.id} source={card.title} /> : <span className="muted">{tr("새 카드")}</span>}</span>
      </p>
      <div className="card-meta">
        {card.dueDate && (
          <span className={days != null && days < 0 ? 'overdue' : days === 0 ? 'today' : undefined}>
            <CalendarDays size={12} />
            {formatDue(card.dueDate)}
            {days != null && days < 0 && tr(" 지남")}
          </span>
        )}
        {card.checkTotal > 0 && (
          <span title={tr("체크리스트")}>
            <ListChecks size={12} />
            {card.checkDone}/{card.checkTotal}
          </span>
        )}
        {card.commentCount > 0 && (
          <span title={tr("댓글")}>
            <MessageSquare size={12} />
            {card.commentCount}
          </span>
        )}
        {card.fileCount > 0 && (
          <span title={tr("첨부파일")}>
            <Paperclip size={12} />
            {card.fileCount}
          </span>
        )}
        <span className="card-end">
          <PriorityIcon priority={card.priority} isDone={isDone} />
          <AssigneeMark user={assignee} size={24} isDone={isDone} />
        </span>
      </div>
      {!isDone && (card.dueDate || isWaiting || card.process) && (
        <div className="card-foot">
          {card.dueDate && <Weeks due={card.dueDate} from={card.dueFrom} />}
          {isWaiting && <span className="waiting-mark" title={tr("앞 단계를 완료해야 시작할 수 있습니다")}><Lock size={12} />{tr(" 대기")}</span>}
          {card.process?.isCritical && <span className="critical-mark" title={tr("늦어지면 전체 일정이 늦어집니다")}>{tr("크리티컬")}</span>}
          <SlackMark card={card} />
        </div>
      )}
    </>
  );
});

const MAX_DOTS = 10; // fit on one line of the narrowest card

/** A dot for every week until the due date. Those that have passed are filled in. The weeks there is no room for are a number. */
function Weeks({ due, from }: { due: string; from: string | null }) {
  const { total, passed } = weeksUntil(due, from);
  const dots = Math.min(total, MAX_DOTS);
  const more = total - Math.max(dots, passed);
  const isLate = daysUntil(due) < 0;
  const text = isLate ? tr("{0}주 일정, 마감 지남", { 0: total }) : tr("{0}주 중 {1}주 지남", { 0: total, 1: passed });
  return (
    <div className="weeks" role="img" aria-label={text} title={text} data-late={isLate || undefined}>
      {Array.from({ length: dots }, (_, i) => <i key={i} data-passed={i < passed || undefined} />)}
      {more > 0 && <span>+{Math.min(more, 999)}</span>}
    </div>
  );
}
