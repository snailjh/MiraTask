import { TranslatedTitle, TranslatedText } from './ContentTranslation.tsx';
import { t as tr } from './i18n.ts';
import { CalendarDays, Lock, MessageSquare, SquareArrowOutUpRight } from 'lucide-react';
import { period } from '../../shared/weekly.ts';
import type { BoardDetail, Card, User } from '../../shared/types.ts';
import { useCard } from './api.ts';
import { formatTime, isWaiting, stageOf } from './format.ts';
import { TranslatedProse } from './Prose.tsx';
import { MentionText } from './MentionText.tsx';
import { Avatar, Dialog, SlackMark } from './ui.tsx';

/** How many of the last comments it shows. The rest are in the card. */
const LAST_COMMENTS = 3;

/**
 * A card to read over what it was opened on, such as the flow of a process, which stays as it was behind it. What is
 * to be changed is changed in the card itself, which `onOpen` goes to.
 */
export function CardPreview({ card, data, users, me, onOpen, onClose }: { card: Card; data: BoardDetail; users: User[]; me: User; onOpen: () => void; onClose: () => void }) {
  const detail = useCard(card.id).data;
  const assignee = users.find((u) => u.id === card.assigneeId);
  const column = data.columns.find((c) => c.id === card.columnId);
  const isDone = stageOf(data.columns, card.columnId) === 'done';
  const parts = data.cards.filter((c) => c.parentId === card.id);
  const comments = detail?.comments.slice(-LAST_COMMENTS) ?? [];
  const isEmpty = !detail?.description?.content?.some((n) => n.content?.length || n.type !== 'paragraph');

  return (
    <Dialog label={tr("카드 미리보기: {0}", { 0: card.title })} className="card-preview" onClose={onClose}>
      <h2>
        <span className="muted">#{card.number}</span> <TranslatedTitle id={card.id} source={card.title} />
      </h2>
      <p className="card-preview-facts">
        <span className="card-preview-column">{column?.name}</span>
        <span>{assignee ? <><Avatar user={assignee} size={18} /> {assignee.name}</> : <span className="muted">{tr("담당자 없음")}</span>}</span>
        <span title={tr("일정")}><CalendarDays size={14} /> {period(card)}</span>
        {card.process && <span>{card.process.total}{tr("단계 중 ")}{card.process.step}{tr("단계")}</span>}
        {card.process?.isCritical && <span className="critical-mark">{tr("크리티컬")}</span>}
        {!isDone && <SlackMark card={card} />}
        {!isDone && isWaiting(card, data) && <span className="waiting-mark"><Lock size={12} />{tr(" 앞 단계를 완료해야 시작할 수 있습니다")}</span>}
      </p>
      <div className="card-preview-body">
        {!detail ? null : isEmpty ? <p className="muted">{tr("본문이 없습니다.")}</p> : <TranslatedProse kind="body" id={card.id} doc={detail.description} />}
        {parts.length > 0 && (
          <section aria-label={tr("하위 작업")}>
            <h3>{tr("하위 작업 ")}<span className="muted">{parts.filter((c) => stageOf(data.columns, c.columnId) === 'done').length}/{parts.length}</span></h3>
            <ul className="card-preview-parts">
              {parts.map((c) => <li key={c.id} data-done={stageOf(data.columns, c.columnId) === 'done' || undefined}><TranslatedTitle id={c.id} source={c.title} /></li>)}
            </ul>
          </section>
        )}
        {comments.length > 0 && (
          <section aria-label={tr("최근 댓글")}>
            <h3><MessageSquare size={14} />{tr(" 댓글 ")}<span className="muted">{detail!.comments.length > LAST_COMMENTS ? tr("{0}개 중 최근 {1}개", { 0: detail!.comments.length, 1: LAST_COMMENTS }) : detail!.comments.length}</span></h3>
            <ul className="comments">
              {comments.map((m) => {
                const user = users.find((u) => u.id === m.userId);
                return (
                  <li key={m.id}>
                    {user && <Avatar user={user} size={24} />}
                    <div>
                      <p className="comment-head">
                        <strong>{user?.name ?? tr("알 수 없음")}</strong>
                        <time className="muted" dateTime={m.createdAt}>{formatTime(m.createdAt)}</time>
                      </p>
                      <div className="comment-body"><TranslatedText kind="comment" id={m.id} source={m.body}>{text=><p><MentionText text={text} users={users} me={me}/></p>}</TranslatedText></div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      <div className="form-actions">
        <button className="button primary" data-autofocus onClick={onOpen}><SquareArrowOutUpRight size={14} />{tr(" 카드 열기")}</button>
      </div>
    </Dialog>
  );
}
