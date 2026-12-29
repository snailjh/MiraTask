import { columnName } from './format.ts';
import { getLanguage, t as tr } from './i18n.ts';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Archive, ArchiveRestore, ArrowRightLeft, BookText, Download, TrashIcon, Users, Webhook } from 'lucide-react';
import { useState } from 'react';
import type { Board, Card, Column, Label, User } from '../../shared/types.ts';
import { columnKey, DraftCard, SortableCard, SubtaskCount, TRASH } from './BoardCards.tsx';
import { linkTo } from './router.ts';
import { SubtaskRows } from './Subtasks.tsx';
import { ConfirmButton, Dialog, StageIcon } from './ui.tsx';

/** A column of a board, the menu of the board, and the trash that cards are dragged to. */

/**
 * At the bottom of the strip beside the board. `isOver`: something is held over it that is not dragged as cards are.
 * Neutral, attached to neither side, where it takes what is dragged from both.
 */
export function Trash({ isDragging, isOver: isHeldOver = false, what = tr("카드를"), isNeutral = false }: { isDragging: boolean; isOver?: boolean; what?: string; isNeutral?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: TRASH });
  return (
    <div ref={setNodeRef} className={isNeutral ? 'strip-tab trash neutral' : 'strip-tab trash'} data-active={isDragging || undefined} data-over={isOver || isHeldOver || undefined} data-tip={isDragging ? undefined : tr("휴지통: {0} 끌어다 놓으면 삭제", { 0: what })}>
      <TrashIcon size={18} aria-label={tr("휴지통")} />
    </div>
  );
}

export function TrashDialog(props: { card: Card; subtaskCount: number; onDelete: () => void; onClose: () => void }) {
  const { card, subtaskCount } = props;
  const inside = [
    subtaskCount && tr("하위 작업 {0}개", { 0: subtaskCount }),
    card.commentCount && tr("댓글 {0}개", { 0: card.commentCount }),
    card.fileCount && tr("첨부파일 {0}개", { 0: card.fileCount }),
  ].filter(Boolean);
  return (
    <Dialog label={card.parentId ? tr("하위 작업 삭제") : tr("카드 삭제")} className="trash-dialog" onClose={props.onClose}>
      <h2>{card.parentId ? tr("하위 작업을") : tr("카드를")}{tr(" 삭제할까요?")}</h2>
      <p className="card-line"><span className="card-key">#{card.number}</span> {card.title}</p>
      <p className="muted">
        {inside.length > 0 && tr("{0}도 함께 삭제됩니다. ", { 0: inside.join(', ') })}
        {card.process ? tr("되돌릴 수 없습니다.") : tr("30일 안에는 보드 메뉴의 '지운 카드'에서 되살릴 수 있습니다.")}
      </p>
      <div className="form-actions">
        <button className="button" data-autofocus onClick={props.onClose}>{tr("취소")}</button>
        <button className="button danger" onClick={props.onDelete}>{tr("삭제")}</button>
      </div>
    </Dialog>
  );
}

/** `onRename` and `onAddColumn` are left out for who does not run the board. */
export function BoardMenu(props: {
  board: Board;
  cardCount: number;
  isDocs?: boolean;
  onOpenGuide: () => void;
  onMembers?: () => void;
  onWebhooks?: () => void;
  /** 지운 카드, or pages: what was deleted on the board, to be put back. */
  onTrash?: () => void;
  canExport?: boolean;
  /** For its owners who are admins: the board in a file, for another Mira Task. */
  onMoveOut?: () => void;
  onRename?: (name: string) => void;
  /** For its owners, once its work is over; or, closed, to open it again. */
  onCloseBoard?: () => void;
  onReopen?: () => void;
  onDelete?: () => void;
}) {
  const [isRenaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  if (isRenaming) {
    return (
      <form
        className="label-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) props.onRename?.(name.trim());
        }}
      >
        <input autoFocus maxLength={60} aria-label={tr("보드 이름")} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
        <div className="form-actions"><button className="button small primary" disabled={!name.trim()}>{tr("저장")}</button></div>
      </form>
    );
  }
  return (
    <>
      <a data-place="boardGuide" {...linkTo(`/b/${props.board.id}/guide`, props.onOpenGuide)}><BookText size={16} />{tr(" 보드 지침서")}</a>
      {props.onMembers && <button data-place="boardShare" onClick={props.onMembers}><Users size={16} />{tr(" 보드 공유")}</button>}
      {props.onWebhooks && <button data-place="boardWebhooks" onClick={props.onWebhooks}><Webhook size={16} />{tr(" 웹훅")}</button>}
      {props.onTrash && <button data-place="boardDeleted" onClick={props.onTrash}><ArchiveRestore size={16} />{props.isDocs ? tr(" 지운 페이지") : tr(" 지운 카드")}</button>}
      {props.canExport && <a href={`/api/boards/${props.board.id}/export.csv?lang=${getLanguage() === 'ko' ? 'ko' : 'en'}`} download data-place="boardCsv"><Download size={16} />{tr(" CSV로 내보내기")}</a>}
      {props.onMoveOut && <button data-place="boardMoveOut" onClick={props.onMoveOut}><ArrowRightLeft size={16} />{tr(" 다른 서버로 옮기기")}</button>}
      {props.onRename && (
        <>
          <hr />
          <button data-place="boardRename" onClick={() => { setName(props.board.name); setRenaming(true); }}>{tr("보드 이름 바꾸기")}</button>
        </>
      )}
      {(props.onCloseBoard || props.onReopen) && (
        <>
          <hr />
          {props.onReopen
            ? <button data-place="boardClose" onClick={props.onReopen}><ArchiveRestore size={16} />{tr(" 보드 다시 열기")}</button>
            : <button data-place="boardClose" onClick={props.onCloseBoard}><Archive size={16} />{tr(" 보드 종료")}</button>}
        </>
      )}
      {props.onDelete && (
        <>
          <hr />
          <ConfirmButton className="danger" data-place="boardDelete" confirmText={props.isDocs ? tr("페이지 {0}개와 함께 영구 삭제", { 0: props.cardCount }) : tr("카드 {0}개와 함께 영구 삭제", { 0: props.cardCount })} onConfirm={props.onDelete}>{tr("보드 삭제")}</ConfirmButton>
        </>
      )}
    </>
  );
}

export function ColumnView(props: {
  boardId: number;
  column: Column;
  isFirst: boolean;
  total: number;
  cards: Card[];
  labels: Label[];
  usersById: Map<number, User>;
  openId: number | undefined;
  openSubtaskId: number | undefined;
  columns: Column[];
  subtasks: Map<number, Card[]>;
  /** The cards whose subtasks are hidden. The others show them. */
  folded: number[];
  /** The cards that have to wait for an earlier step. */
  waiting: Set<number>;
  /** The cards that the user may move. */
  movable: Set<number>;
  /** While a card is dragged that has to wait for an earlier step. */
  isBlocked: boolean;
  onToggle: (id: number) => void;
  /** Whether a subtask is held over it, which only changes its status. */
  isTarget: boolean;
  canEnter: (subtask: Card, columnId: number) => boolean;
  onMoveSubtask: (subtask: Card, columnId: number) => void;
  /** The card being written, when it belongs to this column. */
  draft: Card | null;
  /** In a done column: how many cards were done more than two weeks ago, which are shown only on request. */
  past: number;
  isPastShown: boolean;
  onPast: () => void;
}) {
  const { column, cards } = props;
  const { setNodeRef, isOver } = useDroppable({ id: columnKey(column.id) });

  return (
    <section className={`column ${column.color}`} aria-label={columnName(column.name)} ref={setNodeRef} data-over={((isOver || props.isTarget) && !props.isBlocked) || undefined} data-blocked={props.isBlocked || undefined}>
      <header>
        <StageIcon stage={column.isDone ? 'done' : props.isFirst ? 'todo' : 'doing'} label={column.isDone ? tr("완료 컬럼") : props.isFirst ? tr("시작 전 컬럼") : tr("진행 중 컬럼")} />
        <h3 className="column-title">{columnName(column.name)}</h3>
        <span className="count">{props.total}</span>
      </header>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul className="cards">
          {cards.map((card) => {
            // All of them, wherever they stand: they go with their card.
            const subtasks = props.subtasks.get(card.id);
            return (
            <SortableCard
              key={card.id}
              boardId={props.boardId}
              card={card}
              labels={props.labels}
              usersById={props.usersById}
              isDone={column.isDone}
              isOpen={card.id === props.openId}
              isWaiting={props.waiting.has(card.id)}
              canMove={props.movable.has(card.id)}
            >
              <SubtaskCount
                subtasks={subtasks}
                columns={props.columns}
                isExpanded={!props.folded.includes(card.id)}
                onToggle={() => props.onToggle(card.id)}
              />
              {!props.folded.includes(card.id) && subtasks && (
                <SubtaskRows boardId={props.boardId} subtasks={subtasks} columns={props.columns} usersById={props.usersById} openId={props.openSubtaskId} movable={props.movable} waiting={props.waiting} canEnter={props.canEnter} onMove={props.onMoveSubtask} />
              )}
            </SortableCard>
            );
          })}
          {props.draft && <DraftCard card={props.draft} labels={props.labels} usersById={props.usersById} isDone={column.isDone} />}
        </ul>
      </SortableContext>
      {props.past > 0 && (
        <button className="column-past" aria-expanded={props.isPastShown} onClick={props.onPast}>
          {props.isPastShown ? tr("2주보다 전에 완료한 카드 접기") : tr("2주보다 전에 완료한 카드 {0}개 보기", { 0: props.past })}
        </button>
      )}
    </section>
  );
}
