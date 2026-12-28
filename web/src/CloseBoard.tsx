import { t as tr } from './i18n.ts';
import { useState } from 'react';
import type { BoardDetail } from '../../shared/types.ts';
import { api, boardQuery, queryClient, useAction, useBoards } from './api.ts';
import { tidyBody } from './tidy.ts';
import { inListOrder } from './Pickers.tsx';
import { cardPath, navigate } from './router.ts';
import { Dialog, toast } from './ui.tsx';

/**
 * Closing a board once its work is over: what it means, and what to do with the cards that are not done. They stay
 * with it, or go on in another board of work, each with its subtasks. A process's steps stay where they are.
 */
export function CloseBoardDialog({ data, onClose }: { data: BoardDetail; onClose: () => void }) {
  const action = useAction(onClose);
  const doneColumns = new Set(data.columns.filter((k) => k.isDone).map((k) => k.id));
  const left = data.cards.filter((c) => c.parentId === null && !doneColumns.has(c.columnId) && !c.from);
  const hasSteps = left.some((c) => c.process);
  const boards = inListOrder(useBoards().data ?? []).filter((b) => b.id !== data.board.id && !b.closedAt && b.kind !== 'docs' && !b.isProcess && !b.isTutorial && !b.isPersonal);
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const [isMoving, setMoving] = useState(false);
  const canMove = left.length > 0 && !hasSteps && boards.length > 0;
  return (
    <Dialog label={tr("보드 종료")} className="trash-dialog close-board" onClose={onClose}>
      <h2>{tr("{0} 보드를 종료할까요?", { 0: data.board.name })}</h2>
      <p className="muted">{tr("카드와 댓글, 첨부파일은 그대로 남아 읽고 검색할 수 있습니다. 다만 아무도 고칠 수 없고, 내 작업과 캘린더, 요약에서 빠집니다. 보드 오너는 언제든 다시 열 수 있습니다.")}</p>
      {left.length > 0 && (
        <fieldset className="close-left">
          <legend>{tr("끝나지 않은 카드 {0}장", { 0: left.length })}</legend>
          <label>
            <input type="radio" name="left" checked={!isMoving} onChange={() => setMoving(false)} />
            {tr("그대로 두고 종료")}
          </label>
          <label data-disabled={!canMove || undefined}>
            <input type="radio" name="left" checked={isMoving} disabled={!canMove} onChange={() => { setMoving(true); setMoveTo((id) => id ?? boards[0]?.id ?? null); }} />
            {tr("다른 보드로 옮기고 종료")}
          </label>
          {isMoving && (
            <select aria-label={tr("옮길 보드")} value={moveTo ?? ''} onChange={(e) => setMoveTo(Number(e.target.value))}>
              {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          {hasSteps && <p className="muted">{tr("프로세스의 단계는 다른 보드로 옮길 수 없어 그대로 남습니다.")}</p>}
        </fieldset>
      )}
      <div className="form-actions">
        <button className="button" data-autofocus onClick={onClose}>{tr("취소")}</button>
        <button
          className="button primary"
          disabled={action.isPending || (isMoving && moveTo === null)}
          onClick={() => action.mutate({ method: 'POST', path: `/boards/${data.board.id}/close`, body: { moveTo: isMoving ? moveTo : null } })}
        >
          {isMoving ? tr("옮기고 종료") : tr("종료")}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * The page of what came of a board whose work is over, in a board of documents: made at once, then written by the AI
 * from the board's record in its body, to be read and corrected there.
 */
export function ResultPageDialog({ data, onClose }: { data: BoardDetail; onClose: () => void }) {
  const docs = (useBoards().data ?? []).filter((b) => b.kind === 'docs' && !b.closedAt);
  const [into, setInto] = useState<number | null>(docs[0]?.id ?? null);
  const [title, setTitle] = useState(tr("{0} 결과 정리", { 0: data.board.name }));
  const [isBusy, setBusy] = useState(false);
  const make = async () => {
    if (into === null || !title.trim()) return;
    setBusy(true);
    try {
      const { facts } = await api<{ facts: string }>('GET', `/boards/${data.board.id}/result-facts`);
      const there = await queryClient.fetchQuery(boardQuery(into));
      const made = await api<{ id: number; number: number }>('POST', `/boards/${into}/cards`, { columnId: there.columns[0].id, title: title.trim() });
      onClose();
      navigate(cardPath(into, made.number));
      tidyBody(made.id, facts);
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog label={tr("결과 문서 만들기")} className="trash-dialog close-board" onClose={onClose}>
      <h2>{tr("결과 문서 만들기")}</h2>
      <p className="muted">{tr("AI가 이 보드의 카드와 댓글을 읽고 문서 보드에 결과 문서 초안을 씁니다. 한 일, 결정과 배운 점, 남은 일을 정리하고 카드마다 링크를 겁니다. 다 쓴 뒤 읽어 보고 고쳐 주세요.")}</p>
      {docs.length ? (
        <div className="result-fields">
          <label>{tr("문서 보드")}
            <select value={into ?? ''} onChange={(e) => setInto(Number(e.target.value))}>
              {docs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label>{tr("문서 제목")}
            <input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
        </div>
      ) : <p className="menu-note">{tr("넣을 문서 보드가 없습니다. 먼저 문서 보드를 만들어 주세요.")}</p>}
      <div className="form-actions">
        <button className="button" data-autofocus onClick={onClose}>{tr("취소")}</button>
        <button className="button primary" disabled={isBusy || into === null || !title.trim()} aria-busy={isBusy} onClick={() => void make()}>{tr("만들기")}</button>
      </div>
    </Dialog>
  );
}
