import { t as tr } from './i18n.ts';
import { useState } from 'react';
import { canManageBoardSharing, type BoardDetail, type BoardRole, isAdmin, isSuper, type User } from '../../shared/types.ts';
import { InviteList } from './AdminDialog.tsx';
import { useAction, useBoards, useGroups, useInvites, useUsers } from './api.ts';
import { kindOf } from './Pickers.tsx';
import { LinkBox } from './TeamDialog.tsx';
import { Lock, Users, UsersRound } from 'lucide-react';
import { Avatar, ConfirmBar, ConfirmButton, ConfirmSelect, Dialog } from './ui.tsx';

/**
 * 보드 공유: who sees a board, the whole team if it is public, and who are in it by name or by a group, of whom the
 * owners, by name, run it. Its owners, and the 슈퍼관리자, change that; the others see it.
 */
export function MembersDialog({ data, me, onClose }: { data: BoardDetail; me: User; onClose: () => void }) {
  const { board, members } = data;
  // The list of boards says what kind it is, as the board picker shows it.
  const listed = useBoards().data?.find((b) => b.id === board.id);
  const { Icon: BoardIcon, kind: boardKind } = kindOf(listed ?? { isPersonal: false, isProcess: false, kind: board.kind });
  const users = useUsers().data ?? [];
  const action = useAction();
  const [link, setLink] = useState<{ title: string; url: string } | null>(null);
  // A 슈퍼관리자 owns every team board.
  const canEdit = data.isOwner && canManageBoardSharing(board, me);
  // Who brings someone in looks after them, which 서브관리자 and 슈퍼관리자 do.
  const canInvite = canEdit && isAdmin(me);
  const invites = useInvites(board.id, canEdit).data ?? [];
  const path = `/boards/${board.id}/members`;
  const userOf = (id: number) => users.find((u) => u.id === id);
  // A board keeps one who runs it: an owner by name, or a group that is its owner with someone in it.
  const namedOwners = members.people.filter((p) => p.role === 'owner' && userOf(p.userId)?.active).length;
  const ownerGroups = members.groups.filter((g) => g.role === 'owner' && g.memberIds.some((id) => userOf(id)?.active)).length;
  const owners = namedOwners + ownerGroups;
  const runsByGroup = new Set(members.groups.filter((g) => g.role === 'owner').flatMap((g) => g.memberIds));
  // On a public board everyone on the team sees it, so all of them are listed; on a private one, who were put in,
  // by name or by a group.
  const named = members.people.filter((p) => userOf(p.userId));
  const grouped = new Set(members.groups.flatMap((g) => g.memberIds));
  const groupsOf = (id: number) => members.groups.filter((g) => g.memberIds.includes(id)).map((g) => g.name);
  // Who is in by groups only looks at it unless one of them works on it, or the board is public.
  const works = new Set(members.userIds ?? []);
  const team = [...new Set([...(board.isPublic ? (members.userIds ?? []) : []), ...grouped])]
    .filter((id) => userOf(id)?.active && !named.some((p) => p.userId === id))
    .map((userId) => ({ userId, role: runsByGroup.has(userId) ? ('owner' as const) : works.has(userId) ? ('member' as const) : ('viewer' as const) }));
  /** The only one that runs the board, which is not let go of before another does. */
  const isLastOwnerGroup = (g: (typeof members.groups)[number]) => g.role === 'owner' && namedOwners === 0 && ownerGroups <= 1;
  const roleNames: Record<BoardRole, string> = { owner: tr("오너"), member: tr("멤버"), viewer: tr("보기 전용") };
  const byName = (a: { userId: number }, b: { userId: number }) => userOf(a.userId)!.name.localeCompare(userOf(b.userId)!.name, 'ko');
  const people = [...named.filter((p) => p.role === 'owner'), ...[...named.filter((p) => p.role !== 'owner'), ...team].sort(byName)];
  const others = users.filter((u) => u.active && !u.isAgent && !people.some((p) => p.userId === u.id));
  const groups = useGroups().data ?? [];
  const otherGroups = groups.filter((g) => !members.groups.some((m) => m.groupId === g.id));

  const add = (id: string) => action.mutate({ method: 'PUT', path: `${path}/users/${id}`, body: { role: 'member' } });
  // Picked first, and done only when confirmed below, as it changes who sees the board at once.
  const [picked, pick] = useState<boolean | null>(null);
  const isPending = picked !== null && picked !== board.isPublic;
  const setPublic = (isPublic: boolean) => action.mutate({ method: 'PUT', path: `/boards/${board.id}/public`, body: { isPublic } });
  // Who would no longer see it: on the team, not in it by name, given none of its cards, and not a 슈퍼관리자.
  const given = new Set(data.cards.map((c) => c.assigneeId));
  const losing = team.filter(({ userId }) => !given.has(userId) && !grouped.has(userId) && !isSuper(userOf(userId)!)).length;
  const invite = () =>
    action.mutate(
      { method: 'POST', path: '/invites', body: { boardId: board.id } },
      { onSuccess: ({ token }) => setLink({ title: tr("{0} 보드 초대 링크 (3일 유효, 한 사람만 가입 가능)", { 0: board.name }), url: `${location.origin}/invite/${token}` }) },
    );

  const reaches = [
    { isPublic: true, Icon: Users, name: tr("공개"), about: tr("팀원 누구나 보고 일합니다({0}명)", { 0: members.userIds?.length ?? 0 }) },
    { isPublic: false, Icon: Lock, name: tr("비공개"), about: tr("멤버로 넣은 사람만 보고 일합니다") },
  ];
  const reach = reaches.find((r) => r.isPublic === board.isPublic)!;
  const shown = isPending ? reaches.find((r) => r.isPublic === picked)! : reach;
  const face = (r: (typeof reaches)[number]) => (
    <>
      <r.Icon size={18} />
      <span>
        <b>{r.name}</b>
        <small>{r.about}</small>
      </span>
    </>
  );

  return (
    <Dialog label={tr("보드 공유")} className="team-dialog members-dialog" onClose={onClose}>
      <h2>{tr("보드 공유")}</h2>
      {/* Which board this is, named as the board picker names it. */}
      <p className="share-board">
        <BoardIcon size={18} aria-hidden="true" />
        <b>{listed?.isPersonal ? tr("내 작업") : listed?.isTutorial ? tr("시작하기") : board.name}</b>
        <span>{boardKind}</span>
      </p>
      <h3 className="share-head">{tr("누가 보나요")}</h3>
      {canEdit ? (
        <div className="reach-options" role="group" aria-label={tr("공개 범위")}>
          {reaches.map((r) => (
            <button key={r.name} aria-label={r.name} aria-pressed={r === shown} onClick={() => pick(r.isPublic)}>
              {face(r)}
            </button>
          ))}
        </div>
      ) : (
        <p className="reach-now">{face(reach)}</p>
      )}
      {isPending && (
        <ConfirmBar
          text={
            picked
              ? tr("공개로 바꾸면 팀원 모두가 이 보드를 보고 일합니다.")
              : losing > 0
                ? tr("비공개로 바꾸면 팀원 {0}명이 이 보드를 더 볼 수 없게 됩니다. 카드를 맡은 사람은 멤버로 남습니다.", { 0: losing })
                : tr("비공개로 바꾸면 아래 멤버만 이 보드를 봅니다.")
          }
          label={picked ? tr("공개로 바꾸기") : tr("비공개로 바꾸기")}
          onCancel={() => pick(null)}
          onConfirm={() => setPublic(picked!)}
        />
      )}
      <h3 className="share-head">{tr("멤버 ")}<span className="muted">{people.length}{tr("명")}</span>
      </h3>
      <p className="muted share-note">
        {board.isPublic ? tr("공개 보드라 팀원 모두가 보고 일합니다. 팀 밖의 사람은 이름으로 넣어야 봅니다.") : tr("이 {0}명만 보고 일합니다.", { 0: people.length })}{' '}{tr("오너는 보드 이름, 컬럼, 지침서, 멤버를 바꿉니다. ")}{tr("보기 전용은 보고 댓글만 달고, 카드를 맡지 않습니다.")}</p>
      {data.isOwner && !canEdit && <p className="muted">{tr("다른 사람이 만든 비공개 보드의 멤버 권한과 공개 범위는 변경할 수 없습니다.")}</p>}
      <ul className="member-list">
        {people.map(({ userId, role }) => {
          const u = userOf(userId)!;
          const isLastOwner = role === 'owner' && owners <= 1;
          // On a public board one on the team sees it all the same; only who is from outside it is taken out. Who is in
          // by a group only is taken out of the group.
          const isNamed = named.some((p) => p.userId === userId);
          const isTakenOut = isNamed && (!board.isPublic || u.isGuest);
          // Who is in a group of the board as well goes on seeing it, which is said before they are taken out by name.
          const stays = groupsOf(userId).join(', ');
          return (
            <li key={`user-${userId}`}>
              <Avatar user={u} size={32} />
              <div>
                <strong>{u.name}</strong>
                {u.id === me.id && tr(" (나)")}
                {!canEdit && role !== 'member' && <span className="tag">{roleNames[role]}</span>}
                {!u.active && <span className="tag">{tr("비활성")}</span>}
                {u.isGuest && <span className="tag">{tr("외부")}</span>}
                {groupsOf(userId).map((name) => named.some((p) => p.userId === userId)
                  ? <span key={name} className="tag" title={tr("이름으로도, 그룹으로도 들어와 있습니다. 둘 다 빠져야 이 보드에서 빠집니다")}>{tr("{0} 그룹에도 있음", { 0: name })}</span>
                  : <span key={name} className="tag" title={tr("그룹으로 들어와 있습니다. 그룹에서 빼거나 이 보드에서 그룹을 빼면 빠집니다")}>{name}</span>)}
                <p className="muted">{u.email}</p>
              </div>
              {canEdit && (
                <div className="member-actions">
                  <ConfirmSelect
                    aria-label={tr("{0} 역할", { 0: u.name })}
                    value={role}
                    // On a public board the team works on it all the same: only who is from outside it looks at it only.
                    options={(['owner', 'member', 'viewer'] as const).filter((r) => r !== 'viewer' || !board.isPublic || u.isGuest || role === 'viewer').map((r) => [r, roleNames[r]])}
                    disabled={isLastOwner}
                    title={isLastOwner ? tr("보드 오너가 한 명은 있어야 합니다") : undefined}
                    // Stepping down oneself is asked: it takes away the right to change this board at once. So is
                    // making someone 보기 전용, who lets go of the cards they had there.
                    needs={(next) => next === 'viewer' || (u.id === me.id && next === 'member' && !isSuper(me))}
                    saying={(next) => next === 'viewer' ? tr("보기 전용이 되면 이 보드에서 맡던 카드의 담당자가 없어집니다") : tr("멤버로 내려가면 이 보드의 이름, 컬럼, 지침서, 멤버를 더 바꾸지 못합니다")}
                    onConfirm={(next) => action.mutate({ method: 'PUT', path: `${path}/users/${userId}`, body: { role: next } })}
                  />
                  {isTakenOut && (
                    <ConfirmButton className="button small" disabled={isLastOwner} confirmText={stays ? tr("이름으로만 빠지고 {0} 그룹으로 계속 봅니다", { 0: stays }) : tr("정말 빼기")} onConfirm={() => action.mutate({ method: 'DELETE', path: `${path}/users/${userId}` })}>{tr("빼기")}</ConfirmButton>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {(members.groups.length > 0 || (canEdit && groups.length > 0)) && (
        <>
          <h3 className="share-head">{tr("그룹 ")}<span className="muted">{members.groups.length}{tr("개")}</span></h3>
          <p className="muted share-note">
            {board.isPublic
              ? tr("공개 보드라 그룹이 없어도 팀원 모두가 봅니다. 비공개로 바꾸면 그룹 사람이 계속 봅니다.")
              : tr("멤버 그룹의 사람은 이 보드에서 일하고, 보기 전용 그룹의 사람은 보고 댓글만 답니다. 나중에 그룹에 들어온 사람도 바로 보고, 그룹 사람은 팀원 창의 그룹에서 바꿉니다.")}
            {' '}{tr("오너 그룹의 사람은 모두 오너처럼 보드를 관리합니다.")}
          </p>
          {members.groups.length > 0 && (
            <ul className="member-list">
              {members.groups.map((g) => (
                <li key={g.groupId}>
                  <span className="group-mark"><UsersRound size={16} /></span>
                  <div>
                    <strong>{g.name}</strong>
                    <span className="tag">{tr("{0}명", { 0: g.memberIds.length })}</span>
                    {!canEdit && g.role !== 'member' && <span className="tag">{roleNames[g.role]}</span>}
                    <p className="muted">{g.memberIds.map((id) => userOf(id)?.name).filter(Boolean).join(', ') || tr("아직 아무도 없습니다")}</p>
                  </div>
                  {canEdit && (
                    <div className="member-actions">
                      <ConfirmSelect
                        aria-label={tr("{0} 그룹 역할", { 0: g.name })}
                        value={g.role}
                        // On a public board the team works on it all the same, so a group there runs it or works on it.
                        options={(['owner', 'member', 'viewer'] as const).filter((r) => r !== 'viewer' || !board.isPublic || g.role === 'viewer').map((r) => [r, roleNames[r]])}
                        disabled={isLastOwnerGroup(g)}
                        title={isLastOwnerGroup(g) ? tr("보드 오너가 한 명은 있어야 합니다") : undefined}
                        needs={(next) => next === 'viewer' || next === 'owner'}
                        saying={(next) => next === 'owner' ? tr("{0} 그룹 사람 모두가 보드 이름, 컬럼, 지침서, 멤버를 바꿀 수 있게 됩니다", { 0: g.name }) : tr("이름으로 넣지 않은 그룹 사람은 보기만 하고, 맡던 카드는 담당자가 없어집니다")}
                        onConfirm={(next) => action.mutate({ method: 'PUT', path: `${path}/groups/${g.groupId}`, body: { role: next } })}
                      />
                      <ConfirmButton
                        disabled={isLastOwnerGroup(g)}
                        className="button small"
                        title={board.isPublic ? undefined : tr("이름으로 넣지 않은 그룹 사람은 이 보드에서 빠지고, 맡던 카드는 담당자가 없어집니다")}
                        confirmText={tr("정말 빼기")}
                        onConfirm={() => action.mutate({ method: 'DELETE', path: `${path}/groups/${g.groupId}` })}
                      >{tr("빼기")}</ConfirmButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {link && <LinkBox link={link} />}
      {invites.length > 0 && (
        <>
          <h3>{tr("아직 쓰지 않은 초대 링크")}</h3>
          <InviteList invites={invites} users={users} />
        </>
      )}
      {canEdit && (
        <div className="dialog-foot">
          <select aria-label={tr("멤버 추가")} value="" onChange={(e) => e.target.value && add(e.target.value)} disabled={!others.length}>
            <option value="">{tr("사람 추가")}</option>
            {others.map((u) => <option key={u.id} value={u.id}>{u.name}{u.isGuest ? tr(" (외부)") : ''}</option>)}
          </select>
          {groups.length > 0 && (
            <select aria-label={tr("그룹 추가")} value="" onChange={(e) => e.target.value && action.mutate({ method: 'PUT', path: `${path}/groups/${e.target.value}` })} disabled={!otherGroups.length}>
              <option value="">{tr("그룹 추가")}</option>
              {otherGroups.map((g) => <option key={g.id} value={g.id}>{tr("{0} ({1}명)", { 0: g.name, 1: g.memberIds.length })}</option>)}
            </select>
          )}
          {canInvite && <button className="button" onClick={invite}>{tr("이 보드로 초대 링크")}</button>}
          <span className="muted">
            {canInvite ? tr("초대 링크로 가입한 팀 밖의 사람은 이 보드에서만 일합니다. ") : ''}
            {board.isPublic ? tr("비공개로 바꾸면 이 보드의 카드를 맡은 사람은 멤버로 남습니다. ") : ''}{tr("빠진 사람이 맡던 카드는 담당자가 없어집니다. ")}</span>
        </div>
      )}
    </Dialog>
  );
}
