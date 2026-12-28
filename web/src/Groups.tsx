import { t as tr } from './i18n.ts';
import { UsersRound, X } from 'lucide-react';
import { useState } from 'react';
import { isAdmin, type User } from '../../shared/types.ts';
import { useAction, useBoards, useGroups } from './api.ts';
import { NameForm } from './Pickers.tsx';
import { Avatar, ConfirmButton, EditableText } from './ui.tsx';

/**
 * The groups of the team, under the people: whom the owners of a board put in it at once. 서브관리자 and 슈퍼관리자
 * make them; who made one, and the 슈퍼관리자, change who is in it. A guest from outside is in none.
 */
export function GroupList({ me, people }: { me: User; people: User[] }) {
  const groups = useGroups().data ?? [];
  const boards = useBoards().data ?? [];
  const action = useAction();
  const [made, setMade] = useState(0);
  if (me.isGuest) return null;
  const userOf = (id: number) => people.find((u) => u.id === id);
  const byName = (a: number, b: number) => (userOf(a)?.name ?? '').localeCompare(userOf(b)?.name ?? '', 'ko');
  const boardName = (id: number) => boards.find((b) => b.id === id)?.name;
  return (
    <section className="group-section">
      <h3>{tr("그룹")}</h3>
      <p className="muted">{tr("그룹을 비공개 보드에 넣으면 그 그룹 사람이 모두 그 보드에서 일합니다. 나중에 그룹에 들어온 사람도 바로 보고, 그룹에서 빠지면 그 보드에서도 빠집니다. 그룹은 보드를 보는 범위만 정하고, 역할이나 관리 관계는 바꾸지 않습니다.")}</p>
      {groups.length > 0 ? (
        <ul className="group-list">
          {groups.map((g) => {
            const path = `/groups/${g.id}`;
            const others = people.filter((u) => u.active && !u.isGuest && !g.memberIds.includes(u.id));
            const shown = g.boardIds.map(boardName).filter(Boolean);
            return (
              <li key={g.id}>
                <div className="group-head">
                  <UsersRound size={16} aria-hidden />
                  {g.mayEdit ? (
                    <EditableText value={g.name} label={tr("{0} 그룹 이름", { 0: g.name })} maxLength={40} required onSave={(name) => action.mutate({ method: 'PATCH', path, body: { name } })} />
                  ) : (
                    <strong>{g.name}</strong>
                  )}
                  <span className="muted">{tr("{0}명", { 0: g.memberIds.length })}</span>
                  {g.mayEdit && (
                    <ConfirmButton
                      className="button small"
                      title={g.boardIds.length ? tr("이 그룹으로 보드에 들어온 사람은 그 보드에서 빠집니다") : undefined}
                      confirmText={tr("정말 그룹 삭제")}
                      onConfirm={() => action.mutate({ method: 'DELETE', path })}
                    >{tr("삭제")}</ConfirmButton>
                  )}
                </div>
                <p className="muted group-boards">
                  {shown.length ? tr("들어간 보드: {0}", { 0: shown.join(', ') }) : tr("아직 들어간 보드가 없습니다. 보드 공유에서 그룹을 넣을 수 있습니다.")}
                </p>
                <ul className="group-people">
                  {g.memberIds.toSorted(byName).map((id) => {
                    const u = userOf(id);
                    if (!u) return null;
                    return (
                      <li key={id}>
                        <Avatar user={u} size={22} />
                        <span>{u.name}</span>
                        {!u.active && <span className="tag">{tr("비활성")}</span>}
                        {g.mayEdit && (
                          <ConfirmButton
                            className="icon-button"
                            aria-label={tr("{0}님을 {1} 그룹에서 빼기", { 0: u.name, 1: g.name })}
                            title={g.boardIds.length ? tr("이 그룹으로만 들어온 보드에서는 빠지고, 맡던 카드는 담당자가 없어집니다") : undefined}
                            confirmText={tr("빼기")}
                            onConfirm={() => action.mutate({ method: 'DELETE', path: `${path}/users/${id}` })}
                          ><X size={14} /></ConfirmButton>
                        )}
                      </li>
                    );
                  })}
                  {g.mayEdit && (
                    <li>
                      <select aria-label={tr("{0} 그룹에 사람 추가", { 0: g.name })} value="" disabled={!others.length} onChange={(e) => e.target.value && action.mutate({ method: 'PUT', path: `${path}/users/${e.target.value}` })}>
                        <option value="">{tr("사람 추가")}</option>
                        {others.toSorted((a, b) => a.name.localeCompare(b.name, 'ko')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select>
                    </li>
                  )}
                </ul>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">{tr("아직 그룹이 없습니다.")}</p>
      )}
      {isAdmin(me) && (
        <NameForm key={made} autoFocus={false} label={tr("새 그룹 이름")} placeholder={tr("새 그룹 이름 (예: 퍼블리싱팀)")} button={tr("그룹 만들기")} onSubmit={(name) => action.mutateAsync({ method: 'POST', path: '/groups', body: { name } }).then(() => setMade((n) => n + 1))} />
      )}
    </section>
  );
}
