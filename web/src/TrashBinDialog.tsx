import { t as tr } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { type Board, type TrashItem } from '../../shared/types.ts';
import { api, useAction, useUsers } from './api.ts';
import { formatTime } from './format.ts';
import { cardPath } from './router.ts';
import { ConfirmButton, Dialog, toast } from './ui.tsx';

/**
 * 지운 카드: the cards and pages deleted on a board in the last 30 days, which who deleted one, or the owner of the board,
 * puts back as they were, or deletes for good.
 */
export function TrashBinDialog({ board, isDocs, onClose }: { board: Board; isDocs?: boolean; onClose: () => void }) {
  const items = useQuery({ queryKey: ['trash', board.id], queryFn: () => api<TrashItem[]>('GET', `/boards/${board.id}/trash`), staleTime: 0 });
  const users = useUsers().data ?? [];
  const restore = useAction(({ number }) => {
    toast(isDocs ? tr("페이지를 되살렸습니다.") : tr("#{0} 카드를 되살렸습니다.", { 0: number }), isDocs ? undefined : cardPath(board.id, number));
  });
  const remove = useAction();
  const title = isDocs ? tr("지운 페이지") : tr("지운 카드");
  const list = items.data ?? [];
  return (
    <Dialog label={title} className="team-dialog trash-bin" onClose={onClose}>
      <h2>{title}</h2>
      <p className="muted">{tr("지운 지 30일이 지나면 첨부파일과 함께 영구히 삭제됩니다. 지운 사람과 보드 오너가 되살릴 수 있습니다.")}</p>
      {items.isPending ? (
        <p className="muted">{tr("불러오는 중…")}</p>
      ) : !list.length ? (
        <p className="muted">{isDocs ? tr("지운 페이지가 없습니다.") : tr("지운 카드가 없습니다.")}</p>
      ) : (
        <ul className="webhook-list">
          {list.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{!isDocs && <span className="card-key">#{item.number}</span>} {item.title}</strong>
                <div className="muted">
                  {[
                    users.find((u) => u.id === item.deletedBy)?.name,
                    formatTime(item.deletedAt),
                    item.subtasks > 0 && tr("하위 작업 {0}개", { 0: item.subtasks }),
                  ].filter(Boolean).join(' · ')}
                </div>
              </div>
              {item.mayRestore && (
                <>
                  <button className="button small" disabled={restore.isPending} onClick={() => restore.mutate({ method: 'POST', path: `/trash/${item.id}/restore` })}>{tr("되살리기")}</button>
                  <ConfirmButton className="button small" title={tr("되돌릴 수 없습니다.")} confirmText={tr("영구 삭제")} onConfirm={() => remove.mutate({ method: 'DELETE', path: `/trash/${item.id}` })}>{tr("영구 삭제")}</ConfirmButton>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
