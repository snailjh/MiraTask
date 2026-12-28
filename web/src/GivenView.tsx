import { t as tr } from './i18n.ts';
import { CalendarClock, Circle, CircleCheck, Hammer, type LucideIcon, Send, UserRoundX } from 'lucide-react';
import { useRef } from 'react';
import type { BoardDetail, Card, Column, User } from '../../shared/types.ts';
import { useCardNotes } from './api.ts';
import { daysUnstarted, daysUntil, stageOf, unfinishedBefore } from './format.ts';
import { MentionText } from './MentionText.tsx';
import { Rows, WorkRow } from './Overview.tsx';
import { GIVEN, NOBODY } from './overviewFacts.ts';
import { Rail } from './Rail.tsx';

const NOTED = 20; // cards whose comments are shown

const KEPT = 14 * 86_400_000; // ms, for how long what is done stays

type Given = Card & { columns: Column[] };

/** What someone has written and others do, or nobody yet: of this board, or of all when it is their own. */
export function givenOn(data: BoardDetail, me: User): Given[] {
  if (data.given) return data.given;
  const { cards, columns } = data;
  const since = new Date(Date.now() - KEPT).toISOString();
  return cards
    .filter((c) => {
      const isDone = stageOf(columns, c.columnId) === 'done';
      return c.createdBy === me.id && c.assigneeId !== me.id && (!isDone || (c.assigneeId !== null && c.updatedAt > since));
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
    .map((c) => ({ ...c, columns }));
}

/** The cards someone has written and others do, with what those have said last. */
export function GivenView({ data, users, me }: { data: BoardDetail; users: User[]; me: User }) {
  const given = givenOn(data, me);
  const isOwn = !!data.given;
  const notes = useCardNotes(given.filter((c) => c.commentCount).slice(0, NOTED).map((c) => c.id)).data ?? [];
  const area = useRef<HTMLDivElement>(null);

  const stage = (c: Given) => stageOf(c.columns, c.columnId);
  const isLate = (c: Given) => c.assigneeId !== null && stage(c) !== 'done' && !!c.dueDate && daysUntil(c.dueDate) < 0;
  const groups = ([
    [NOBODY, UserRoundX, (c) => c.assigneeId === null],
    [tr("마감이 지난 일"), CalendarClock, isLate],
    [tr("진행 중"), Hammer, (c) => c.assigneeId !== null && stage(c) === 'doing' && !isLate(c)],
    [tr("시작 전"), Circle, (c) => c.assigneeId !== null && stage(c) === 'todo' && !isLate(c)],
    [tr("최근 2주 안에 끝난 일"), CircleCheck, (c) => stage(c) === 'done'],
  ] satisfies [string, LucideIcon, (c: Given) => boolean][])
    .map(([name, Icon, fits]) => ({ name, Icon, cards: given.filter(fits) }))
    .filter((g) => g.cards.length);

  const row = (card: Given) => {
    const said = notes.find((n) => n.id === card.id)?.comments.findLast((m) => m.userId !== me.id);
    return (
      <WorkRow key={card.id} card={card} boardId={data.board.id} columns={card.columns} before={unfinishedBefore(card, data)} unstarted={daysUnstarted(card, { cards: data.cards, columns: card.columns })} parentTitle={data.cards.find((c) => c.id === card.parentId)?.title} users={users}>
        {said && (
          <span className="work-said">
            <b>{users.find((u) => u.id === said.userId)?.name}</b> <MentionText text={said.text} users={users} me={me} />
          </span>
        )}
      </WorkRow>
    );
  };

  return (
    <>
      <Rail items={groups.map(({ name, Icon, cards }) => ({ id: name, name, Icon, count: cards.length }))} area={area} />
      <section className="overview" aria-label={tr(GIVEN)}>
        <header className="panel-header"><h2><Send size={18} />{isOwn ? tr(GIVEN) : tr("{0}에서 {1}", { 0: data.board.name, 1: tr(GIVEN) })}</h2></header>
        <div className="panel-body" ref={area}>
          {groups.map(({ name, Icon, cards }) => (
            <section key={name} data-section={name} aria-label={tr(name)}>
              <h3><Icon size={16} />{tr(name)} <span className="count">{cards.length}</span></h3>
              <Rows>{cards.map(row)}</Rows>
            </section>
          ))}
          {!given.length && <p className="muted">{!isOwn && tr("이 보드에는 ")}{tr("맡긴 일이 없습니다. 내가 만든 카드의 담당자를 다른 사람으로 정하면 여기에 모입니다.")}</p>}
        </div>
      </section>
    </>
  );
}
