import { getLanguage, t as tr, messages } from './i18n.ts';
import { ArrowRight, type LucideIcon, PenLine, RotateCcwClock, UserRoundCheck, UserRoundCog, UserRoundMinus } from 'lucide-react';
import { Suspense, type ReactNode } from 'react';
import type { BoardDetail, Card, User } from '../../shared/types.ts';
import { useAssignments, useCard } from './api.ts';
import { formatTime } from './format.ts';
import { linkTo, type CardPage } from './router.ts';
import { Avatar } from './ui.tsx';
import { Versions } from './lazyParts.tsx';

/** What the strip offers about the open card, beside the card itself. */
export const CARD_PAGES: { id: CardPage; name: string; Icon: LucideIcon }[] = messages([
  { id: 'versions', name: '본문 버전 기록', Icon: RotateCcwClock },
  { id: 'assignees', name: '담당 이력', Icon: UserRoundCog },
]);

/** One of these pages. Closing it leads back to the card. */
/** `canWork`: whether the user may change the card, and so bring back an earlier body. */
/** `board`: the board that the card is on. */
export function CardPageView({ page, card, board, path, users, canWork, onClose }: { page: CardPage; card: Card; board: BoardDetail; path: string; users: User[]; canWork: boolean; onClose: () => void }) {
  const { name, Icon } = CARD_PAGES.find((p) => p.id === page)!;
  return (
    <section className="card-page" aria-label={name}>
      <header className="panel-header">
        <div className="panel-name">
          <a {...linkTo(path)} title={tr("카드로 돌아가기")}>↑ #{card.number} {card.title}</a>
          <h2><Icon size={18} />{name}</h2>
        </div>
      </header>
      {page === 'versions' && <Suspense fallback={null}><Versions cardId={card.id} users={users} canRestore={canWork} onRestored={onClose} /></Suspense>}
      {page === 'assignees' && <Assignees card={card} users={users} />}
    </section>
  );
}

/** Who wrote the card and who it was given to since, oldest first. */
function Assignees({ card, users }: { card: Card; users: User[] }) {
  const created = useCard(card.id).data?.createdAt;
  const given = useAssignments(card.id).data;
  if (!created || !given) return null;
  const person = (id: number | null) => {
    const user = users.find((u) => u.id === id);
    return <span className="person">{user && <Avatar user={user} size={22} />} {user?.name ?? tr("알 수 없음")}</span>;
  };
  return (
    <div className="panel-body">
      <ol className="timeline">
        <Event Icon={PenLine} what={tr("작성")} at={created}>{person(card.createdBy)}</Event>
        {given.map(({ id, userId, actorId, at }, i) => {
          const before = given[i - 1]?.userId ?? null;
          const by = users.find((u) => u.id === actorId)?.name;
          if (userId === null) return <Event key={id} Icon={UserRoundMinus} what={tr("담당자 해제")} at={at} by={by}>{person(before)}</Event>;
          return (
            <Event key={id} Icon={before === null ? UserRoundCheck : UserRoundCog} what={before === null ? tr("담당자 지정") : tr("담당자 변경")} at={at} by={by} isCurrent={i === given.length - 1}>
              {before !== null && <>{person(before)} <ArrowRight size={12} className="timeline-arrow" aria-label={tr("에서")} /> </>}
              {person(userId)}
            </Event>
          );
        })}
      </ol>
      {!given.length && <p className="muted">{tr("아직 담당자를 정하지 않았습니다.")}</p>}
    </div>
  );
}

function Event({ Icon, what, at, by, isCurrent, children }: { Icon: LucideIcon; what: string; at: string | null; by?: string; isCurrent?: boolean; children: ReactNode }) {
  return (
    <li aria-current={isCurrent || undefined}>
      <span className="timeline-dot"><Icon size={16} /></span>
      <div>
        <b>{what}{isCurrent && <em>{tr("현재")}</em>}</b>
        <p>{children}</p>
        <small title={at ? new Date(at).toLocaleString(getLanguage()) : undefined}>
          {at ? formatTime(at) : tr("기록 시작 전")}{by && tr(" · {0} 님이 {1}", { 0: by, 1: what.split(' ')[1] })}
        </small>
      </div>
    </li>
  );
}
