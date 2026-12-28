import { TranslatedTitle } from './ContentTranslation.tsx';
import { t as tr } from './i18n.ts';
import { useDraggable } from '@dnd-kit/core';
import { CalendarDays, CornerDownRight, ListTree, Plus, Search } from 'lucide-react';
import { type MouseEvent, useState } from 'react';
import { NO_RIGHTS, rightsOf } from '../../shared/ownership.ts';
import { isSuper, type BoardDetail, type Card, type Column, type User } from '../../shared/types.ts';
import { useAction, useSaveCard, type CardPatch } from './api.ts';
import { daysUntil, formatDue, stageOf } from './format.ts';
import { cardPath, linkTo } from './router.ts';
import { AssigneeMark, isEnter, PartHead, PeopleOptions, PriorityIcon, StatusSelect } from './ui.tsx';

/** The subtasks of the open card, where they are written, handed out and finished. */
export function Subtasks({ card, board, users, me, pathTo, canAdd, onOthersBoard }: { card: Card; board: BoardDetail; users: User[]; me: User; pathTo: (boardId: number, number: number) => string; canAdd: boolean; onOthersBoard: boolean }) {
  const { columns } = board;
  const action = useAction();
  const saveCard = useSaveCard();
  // null while nothing is being added.
  const [title, setTitle] = useState<string | null>(null);
  const subtasks = board.cards.filter((c) => c.parentId === card.id);
  const doneCount = subtasks.filter((s) => stageOf(columns, s.columnId) === 'done').length;
  const save = (id: number, patch: CardPatch) => void saveCard(id, patch).catch(() => {}); // the error is already shown as a toast

  const add = (text: string) => {
    if (!text.trim()) return;
    action
      .mutateAsync({
        method: 'POST',
        path: `/boards/${board.board.id}/cards`,
        body: { columnId: columns[0].id, parentId: card.id, title: text },
      })
      .catch(() => setTitle((now) => now || text)); // nothing written is lost
  };

  return (
    <section className="subtask-section" data-section="subtasks" aria-label={tr("하위 작업")}>
      <PartHead name={tr("하위 작업")} Icon={ListTree} count={subtasks.length > 0 && `${doneCount}/${subtasks.length}`}>
        {canAdd && <button className="icon-button" aria-label={tr("하위 작업 추가")} title={tr("하위 작업 추가")} disabled={title !== null} onClick={() => setTitle('')}><Plus size={16} /></button>}
      </PartHead>
      {subtasks.length > 0 && (
        <ul>
          {subtasks.map((s) => {
            const stage = stageOf(columns, s.columnId);
            const assignee = users.find((u) => u.id === s.assigneeId);
            const isLate = s.dueDate !== null && stage !== 'done' && daysUntil(s.dueDate) < 0;
            const rights = board.canWork ? rightsOf(s, board.cards, me.id, onOthersBoard, isSuper(me)) : NO_RIGHTS;
            return (
              <li key={s.id} data-done={stage === 'done' || undefined}>
                <StatusSelect columns={columns} columnId={s.columnId} label={tr("{0} 상태", { 0: s.title })} disabled={!rights.work} onPick={(columnId) => save(s.id, { columnId })} />
                <div>
                  <a {...linkTo(pathTo(board.board.id, s.number))}><TranslatedTitle id={s.id} source={s.title} /></a>
                  {s.dueDate && (
                    <span className={isLate ? 'sub-due overdue' : 'sub-due'}>
                      <CalendarDays size={12} /> {formatDue(s.dueDate)}
                    </span>
                  )}
                  <PriorityIcon priority={s.priority} />
                  <label className="sub-assignee" title={assignee ? tr("담당자: {0}", { 0: assignee.name }) : tr("담당자 미지정")}>
                    <AssigneeMark user={assignee} size={22} isDone={stage === 'done'} />
                    <select
                      aria-label={tr("{0} 담당자", { 0: s.title })}
                      value={s.assigneeId ?? ''}
                      disabled={!rights.assign}
                      onChange={(e) => save(s.id, { assigneeId: Number(e.target.value) || null })}
                    >
                      <PeopleOptions users={users} me={me} chosen={s.assigneeId} members={board.members.userIds} />
                    </select>
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {title !== null && (
        <input
          autoFocus
          maxLength={300}
          aria-label={tr("새 하위 작업 제목")}
          placeholder={tr("제목을 적고 Enter. 이어서 더 적을 수 있습니다.")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            setTitle(null);
            add(title);
          }}
          onKeyDown={(e) => {
            if (!isEnter(e) || e.metaKey || e.ctrlKey) return;
            setTitle('');
            add(title);
          }}
        />
      )}
    </section>
  );
}

/** Neither lifts nor opens the card around it. */
const inSelect = (e: MouseEvent) => (e.target as Element).closest('select') && e.stopPropagation();

export const subtaskKey = (id: number) => `sub-${id}`;
export const subtaskOf = (key: unknown) => (typeof key === 'string' && key.startsWith('sub-') ? Number(key.slice(4)) : null);

/**
 * The subtasks of a card on the board, under it wherever they stand. Each has its status, and its title opens it. Those
 * the user may move, which `movable` says, change their status there or by being dragged to another column.
 */
export function SubtaskRows(props: { boardId: number; subtasks: Card[]; columns: Column[]; usersById: Map<number, User>; openId?: number; movable?: Set<number>; waiting?: Set<number>; canEnter?: (subtask: Card, columnId: number) => boolean; onMove?: (subtask: Card, columnId: number) => void }) {
  return (
    <ul className="subtask-rows" onKeyDown={(e) => e.stopPropagation()} onMouseDown={inSelect} onClick={inSelect}>
      {props.subtasks.map((s) => (
        <SubtaskRow key={s.id} {...props} subtask={s} canMove={!!props.onMove && !!props.movable?.has(s.id)} />
      ))}
    </ul>
  );
}

function SubtaskRow({ subtask: s, canMove, ...props }: Parameters<typeof SubtaskRows>[0] & { subtask: Card; canMove: boolean }) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: subtaskKey(s.id), disabled: !canMove });
  const assignee = s.assigneeId === null ? undefined : props.usersById.get(s.assigneeId);
  const isDone = stageOf(props.columns, s.columnId) === 'done';
  const link = linkTo(cardPath(props.boardId, s.number, s.from?.boardId));
  return (
    <li
      ref={setNodeRef}
      {...(canMove ? listeners : {})}
      aria-roledescription={canMove ? tr("이동할 수 있는 하위 작업") : undefined}
      aria-describedby={canMove ? attributes['aria-describedby'] : undefined}
      data-dragging={isDragging || undefined}
      data-done={isDone || undefined}
      aria-current={s.id === props.openId || undefined}
      title={props.waiting?.has(s.id) ? tr("앞 단계가 끝나야 합니다") : undefined}
    >
      <StatusSelect
        columns={props.columns}
        columnId={s.columnId}
        label={tr("{0} 상태", { 0: s.title })}
        disabled={!canMove}
        canEnter={props.canEnter && ((id) => props.canEnter!(s, id))}
        onPick={(id) => props.onMove?.(s, id)}
      />
      <a
        {...link}
        draggable={false}
        onClick={(e: MouseEvent<HTMLAnchorElement>) => {
          e.stopPropagation();
          link.onClick(e);
        }}
      >
        <span className="sub-title"><TranslatedTitle id={s.id} source={s.title} /></span>
        <AssigneeMark user={assignee} size={18} isDone={isDone} />
      </a>
    </li>
  );
}

/** A menu page for choosing the card that this one becomes a subtask of. */
export function ParentPicker({ card, cards, onPick }: { card: Card; cards: Card[]; onPick: (id: number) => void }) {
  const [text, setText] = useState('');
  const query = text.trim().toLowerCase();
  const found = cards.filter(
    (c) => c.parentId === null && c.id !== card.id && (c.title.toLowerCase().includes(query) || `#${c.number}` === query),
  );
  return (
    <div className="parent-picker">
      <label className="search">
        <Search size={16} />
        <input type="search" autoFocus aria-label={tr("상위 카드 찾기")} placeholder={tr("상위 카드 찾기")} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {found.slice(0, 50).map((c) => (
        <button key={c.id} onClick={() => onPick(c.id)}>
          <CornerDownRight size={14} /> <span><TranslatedTitle id={c.id} source={c.title} /></span> <small>#{c.number}</small>
        </button>
      ))}
      {!found.length && <p className="menu-note">{tr("맞는 카드가 없습니다.")}</p>}
    </div>
  );
}
