import { messages, t as tr } from './i18n.ts';
import { Check, ChevronDown, ChevronUp, Ellipsis, Eye, Pencil, Plus, Users, UsersRound } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { canManageBoardSharing, type BoardItem, type Group, type GroupRole, isAdmin as isAdminRole, isSuper as isSuperRole, ROLE_NAMES as sourceRoles, ROLES, type User } from '../../shared/types.ts';
import { queryClient, useAction, useBoard, useBoards, useGroups, useUsers } from './api.ts';
import { GroupList } from './Groups.tsx';
import { InvitationMoves, InvitationRoot, InvitationRow, InvitationHandle } from './InvitationTree.tsx';
import { MembersDialog } from './MembersDialog.tsx';
import { Avatar, ConfirmButton, ConfirmSelect, Dialog, Menu, PrivateMark, PublicMark, Tick, toast } from './ui.tsx';
import { copyText } from './clipboard.ts';

/** The people in the order of the family tree: who brought someone in comes first, and those they brought in under them. */
function byTree(people: User[]): { user: User; depth: number }[] {
  const here = new Set(people.map((u) => u.id));
  const under = (id: number | null) =>
    people.filter((u) => (id === null ? u.invitedBy === null || !here.has(u.invitedBy) : u.invitedBy === id)).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const rows: { user: User; depth: number }[] = [];
  const add = (u: User, depth: number) => {
    rows.push({ user: u, depth });
    for (const v of under(u.id)) add(v, depth + 1);
  };
  for (const u of under(null)) add(u, 0);
  return rows;
}

/** Whom `me` looks after: a 슈퍼관리자 everyone, a 서브관리자 who are below them in the tree. */
function lookedAfter(me: User, people: User[]): Set<number> {
  if (isSuperRole(me)) return new Set(people.map((u) => u.id));
  const ids = new Set<number>();
  if (!isAdminRole(me)) return ids;
  const walk = (id: number) => {
    for (const u of people) if (u.invitedBy === id && !ids.has(u.id)) (ids.add(u.id), walk(u.id));
  };
  walk(me.id);
  return ids;
}

/** Whether someone runs a board by being its owner: by name, or in a group that is its owner. */
const ownsBy = (b: BoardItem, userId: number, groups: Group[]) =>
  b.people.some((p) => p.userId === userId && p.role === 'owner') ||
  b.groups.some((p) => p.role === 'owner' && groups.some((g) => g.id === p.groupId && g.memberIds.includes(userId)));

export function TeamDialog({ me, onClose }: { me: User; onClose: () => void }) {
  const users = useUsers();
  const boards = useBoards().data ?? [];
  const teamGroups = useGroups().data ?? [];
  const action = useAction();
  const [link, setLink] = useState<{ title: string; url: string } | null>(null);
  const isAdmin = isAdminRole(me);
  const isSuper = isSuperRole(me);
  const [inviteRole, setInviteRole] = useState<'admin' | 'member' | 'guest'>(isSuper ? 'admin' : 'member');
  const [inviteBoard, setInviteBoard] = useState<number | null>(null);
  const inviteBoards = boards.filter((b) => !b.isPersonal && !b.isTutorial && canManageBoardSharing(b, me) &&
    (isSuper || ownsBy(b, me.id, teamGroups)));
  const externalBoard = inviteBoards.find((b) => b.id === inviteBoard);
  /** The AI's accounts are kept apart, in 관리 → AI 에이전트. */
  const people = users.data?.filter((u) => !u.isAgent) ?? [];
  const supers = people.filter((u) => u.role === 'super' && u.active).length;
  const mine = lookedAfter(me, people);

  const setRole = (u: User, role: User['role']) =>
    action.mutate(
      { method: 'PATCH', path: `/users/${u.id}`, body: { role } },
      { onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['me'] }) }, // it may be our own
    );

  const makeLink = (path: string, title: string, body?: object) =>
    action.mutate(
      { method: 'POST', path, body },
      { onSuccess: ({ token }) => setLink({ title, url: `${location.origin}/invite/${token}` }) },
    );

  return (
    <Dialog label={tr("팀원")} className="side-panel team-dialog" onClose={onClose}>
      <h2><Users size={18} aria-hidden="true" />{tr("팀원")}</h2>
      <TeamTable
        people={people}
        me={me}
        controls={(u) => {
          const manages = isAdmin && u.id !== me.id && mine.has(u.id);
          const picksRole = manages && isSuper && u.active;
          const stepsDown = isSuper && u.id === me.id && supers > 1;
          const role = picksRole ? (
            <ConfirmSelect
              className="role-pick"
              aria-label={tr("{0}의 역할", { 0: u.name })}
              value={u.role}
              options={ROLES.toReversed().map((r) => [r, roleNames[r]])}
              saying={(r) => tr("{0}님을 {1}로 바꿉니다. 할 수 있는 일이 바로 달라집니다", { 0: u.name, 1: roleNames[r as User['role']] })}
              onConfirm={(r) => setRole(u, r as User['role'])}
            />
          ) : null;
          if (!manages && !stepsDown) return { role };
          const menu = (
            <Menu label={tr("{0} 관리", { 0: u.name })} tip={tr("관리")} trigger={<Ellipsis size={16} />}>
              {(close) => {
                const then = (f: () => void) => () => {
                  f();
                  close();
                };
                return stepsDown ? (
                  <ConfirmButton title={tr("서브관리자로 내려갑니다")} confirmText={tr("정말 내 슈퍼관리자 해제")} onConfirm={then(() => setRole(u, 'admin'))}>{tr("슈퍼관리자 해제")}</ConfirmButton>
                ) : (
                  <>
                    {u.isGuest && u.active && (
                      <ConfirmButton title={tr("공개 보드도 모두 보게 됩니다")} confirmText={tr("정말 팀원으로")} onConfirm={then(() => action.mutate({ method: 'PATCH', path: `/users/${u.id}`, body: { isGuest: false } }))}>{tr("팀원으로")}</ConfirmButton>
                    )}
                    {u.active && (
                      <button onClick={then(() => makeLink(`/users/${u.id}/reset`, tr("{0}님의 비밀번호 재설정 링크 (24시간 유효, 한 번만 사용)", { 0: u.name })))}>{tr("비밀번호 재설정")}</button>
                    )}
                    {u.hasOtp && (
                      <ConfirmButton
                        title={tr("휴대폰을 잃어버린 팀원이 비밀번호만으로 로그인하게 합니다")}
                        confirmText={tr("정말 2단계 인증 해제")}
                        onConfirm={then(() => action.mutate({ method: 'DELETE', path: `/users/${u.id}/otp` }))}
                      >{tr("2단계 인증 해제")}</ConfirmButton>
                    )}
                    {u.active ? (
                      <ConfirmButton
                        title={people.some((v) => v.invitedBy === u.id) ? tr("이 사람이 초대한 팀원은 한 단계 위로 옮겨집니다") : undefined}
                        confirmText={tr("정말 비활성화")}
                        onConfirm={then(() => action.mutate({ method: 'PATCH', path: `/users/${u.id}`, body: { active: false } }))}
                      >{tr("비활성화")}</ConfirmButton>
                    ) : (
                      <button onClick={then(() => action.mutate({ method: 'PATCH', path: `/users/${u.id}`, body: { active: true } }))}>{tr("다시 활성화")}</button>
                    )}
                  </>
                );
              }}
            </Menu>
          );
          return { role, menu };
        }}
      />
      {link && <LinkBox link={link} />}
      {isAdmin ? (
        <div className="dialog-foot">
          <select aria-label={tr("초대할 역할")} value={inviteRole} disabled={action.isPending} onChange={(e) => { setInviteRole(e.target.value as typeof inviteRole); setLink(null); }}>
            {isSuper && <option value="admin">{tr("서브관리자로")}</option>}
            <option value="member">{tr("일반멤버로")}</option>
            {!isSuper && <option value="guest">{tr("외부로")}</option>}
          </select>
          {inviteRole === 'guest' && <select aria-label={tr("외부 초대 보드")} value={externalBoard?.id ?? ''} disabled={action.isPending} onChange={(e) => { setInviteBoard(e.target.value ? Number(e.target.value) : null); setLink(null); }}>
            <option value="">{tr("초대할 보드 선택")}</option>
            {inviteBoards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>}
          <button className="button primary" disabled={action.isPending || (inviteRole === 'guest' && !externalBoard)} onClick={() => {
            if (inviteRole === 'guest') {
              if (externalBoard) makeLink('/invites', tr("{0} 외부 초대 링크 (3일 유효, 한 사람만 가입 가능)", { 0: externalBoard.name }), { boardId: externalBoard.id });
            } else makeLink('/invites', tr("{0} 초대 링크 (3일 유효, 한 사람만 가입 가능)", { 0: roleNames[inviteRole] }), { role: inviteRole });
          }}>{tr("초대 링크 만들기")}</button>
          <span className="muted">{inviteRole === 'guest'
            ? inviteBoards.length ? tr("외부 사용자는 선택한 보드에서만 일하며, 다른 공개 보드는 보지 못합니다. 링크 하나로 한 사람만 가입합니다.") : tr("외부로 초대할 수 있는 보드가 없습니다. 먼저 보드를 만들어 주세요.")
            : tr("링크 하나로 한 사람만 가입하고, 가입한 사람은 내 아래에 들어와 내가 관리합니다.")}</span>
        </div>
      ) : (
        <p className="muted">{tr("팀원 초대는 서브관리자나 슈퍼관리자에게 요청해 주세요.")}</p>
      )}
      <GroupList me={me} people={people} />
    </Dialog>
  );
}

/**
 * The team in the order of the family tree, and on which boards each works: along a row the boards of a person, down
 * a column the people of a board. The public boards are one column, as the whole team works on them. Only the boards
 * the viewer sees are there, and a board's name opens its 보드 공유. On a private board that the viewer runs, a cell
 * says who someone is on it.
 */
function TeamTable({ people, me, controls }: { people: User[]; me: User; controls: (u: User) => { role: ReactNode; menu?: ReactNode } }) {
  const boards = (useBoards().data ?? []).filter((b) => !b.isPersonal && !b.isTutorial);
  const open = boards.filter((b) => b.isPublic);
  const closed = boards.filter((b) => !b.isPublic);
  const [shown, setShown] = useState<number | null>(null);
  const [isListed, list] = useState(false);
  const groups = useGroups().data ?? [];
  const action = useAction();
  const rows = byTree(people);
  /** Its owners change who is on a board, and the 슈퍼관리자 on every one. */
  const runs = (b: BoardItem) => isSuperRole(me) || (canManageBoardSharing(b, me) && ownsBy(b, me.id, groups));
  /** Who runs a board, by name, and the groups that are its owners with someone in them. */
  const owners = (b: BoardItem) => b.people.filter((p) => p.role === 'owner' && people.some((u) => u.id === p.userId && u.active)).length
    + b.groups.filter((p) => p.role === 'owner' && groups.some((g) => g.id === p.groupId && g.memberIds.some((id) => people.some((u) => u.id === id && u.active)))).length;
  const working = rows.filter(({ user: u }) => u.active);
  /** The groups in a board that someone is in. */
  const groupsOf = (u: User, b: BoardItem, role?: GroupRole) =>
    groups.filter((g) => b.groups.some((p) => p.groupId === g.id && (!role || p.role === role)) && g.memberIds.includes(u.id));
  /**
   * How someone is on a board that not everyone is on. Who works on it by name or by a group does; who only looks at
   * it, as 보기 전용, does nothing else there.
   */
  const place = (u: User, b: BoardItem) => {
    const named = b.people.find((p) => p.userId === u.id);
    if (named?.role === 'owner') return 'owner';
    if (!u.isGuest && groupsOf(u, b, 'owner').length) return 'groupOwner';
    if (named && named.role !== 'viewer') return named.role;
    if (!u.isGuest && groupsOf(u, b, 'member').length) return 'group';
    if (u.role === 'super') return 'super';
    if (named) return 'viewer';
    if (!u.isGuest && groupsOf(u, b).length) return 'groupViewer';
    return null;
  };
  const what = { owner: tr("오너"), member: tr("멤버"), viewer: tr("보기 전용"), group: tr("그룹으로 일함"), groupOwner: tr("그룹으로 오너"), groupViewer: tr("그룹으로 보기만 함"), super: tr("슈퍼관리자라서 모든 보드를 봄") };
  return (
    <InvitationMoves people={people} enabled={isSuperRole(me)}>
      <p className="muted">{tr("초대한 사람 아래에 그 사람이 데려온 사람이 들여 쓰여 나옵니다. 오른쪽 칸은 그 사람이 일하는 보드이고, 공개 보드는 외부를 뺀 팀원 모두가 함께 씁니다. ")}{closed.some(runs)
          ? tr(" 연필이나 +가 표시된 칸은 권한을 수정할 수 있습니다. 보드 이름을 누르면 보드 공유 창이 열립니다.")
          : closed.length > 0 && tr(" 보드 이름을 누르면 보드 공유 창이 열립니다.")}
      </p>
      {isSuperRole(me) && <p className="muted">{tr("왼쪽 손잡이를 다른 관리자 위로 끌면 하위 팀원도 함께 이동합니다. 역할과 보드 공유 권한은 유지됩니다.")}</p>}
      <InvitationRoot />
      <div className="team-table">
        <table>
          <thead>
            <tr>
              <th scope="col">{tr("사람")}</th>
              <th scope="col">
                {open.length > 0 ? (
                  <button className="public-toggle" aria-expanded={isListed} title={isListed ? tr("공개 보드 목록 접기") : tr("공개 보드 목록 펼치기")} onClick={() => list(!isListed)}>
                    <PublicMark /> {tr("공개 보드 {0}개", { 0: open.length })} {isListed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                ) : (
                  <span><PublicMark />{tr(" 공개 보드 0개")}</span>
                )}
                <small>{working.filter(({ user: u }) => !u.isGuest).length}{tr("명")}</small>
                {isListed && open.length > 0 && (
                  <ul className="public-list">
                    {open.map((b) => (
                      <li key={b.id}>
                        <button title={tr("{0}: 보드 공유 보기", { 0: b.name })} onClick={() => setShown(b.id)}>{b.name}</button>
                      </li>
                    ))}
                  </ul>
                )}
              </th>
              {closed.map((b) => (
                <th key={b.id} scope="col">
                  <button title={tr("{0}: 보드 공유 보기", { 0: b.name })} onClick={() => setShown(b.id)}><PrivateMark /> {b.name}</button>
                  <span className="board-creator">{tr("{0} 생성", { 0: people.find((u) => u.id === b.createdBy)?.name ?? tr("알 수 없는 사용자") })}</span>
                  <small>{working.filter(({ user: u }) => place(u, b)).length}{tr("명")}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ user: u, depth }) => {
              const { role, menu } = controls(u);
              return (
                <InvitationRow key={u.id} user={u} depth={depth}>
                  <th scope="row">
                    <div className="who" style={{ '--depth': depth } as CSSProperties}>
                      <InvitationHandle />
                      <Avatar user={u} size={32} />
                      <div>
                        <strong>{u.name}</strong>
                        {u.id === me.id && tr(" (나)")}
                        {u.role !== 'member' && !role && <span className="tag">{roleNames[u.role]}</span>}
                        {u.isGuest && <span className="tag" title={tr("한 보드로만 초대된 팀 밖의 사람입니다. 공개 보드는 보지 못합니다")}>{tr("외부")}</span>}
                        {u.hasOtp && <span className="tag" title={tr("로그인할 때 인증 앱의 코드도 입력합니다")}>{tr("2단계 인증")}</span>}
                        {!u.active && <span className="tag">{tr("비활성")}</span>}
                        {groups.filter((g) => g.memberIds.includes(u.id)).map((g) => (
                          <span key={g.id} className="tag group-tag" title={tr("{0} 그룹", { 0: g.name })}><UsersRound size={12} aria-hidden />{g.name}</span>
                        ))}
                        <p className="muted">{u.email}</p>
                      </div>
                      {role}
                      {menu}
                    </div>
                  </th>
                  <td title={u.isGuest ? tr("{0}: 외부라서 공개 보드는 보지 못합니다", { 0: u.name }) : tr("{0}: 공개 보드에서 일함", { 0: u.name })}>
                    {!u.isGuest && <Check size={16} aria-label={tr("일함")} />}
                  </td>
                  {closed.map((b) => {
                    const p = place(u, b);
                    const mark = p === 'owner' || p === 'groupOwner' ? <span className="tag">{tr("오너")}</span> : p === 'viewer' || p === 'groupViewer' ? <Eye size={16} aria-label={what[p]} /> : p && <Check size={16} aria-label={what[p]} />;
                    const lastOwner = p === 'owner' && owners(b) <= 1;
                    // In a group of the board as well, they go on seeing it when taken out by name.
                    const isNamed = p === 'owner' || p === 'member' || p === 'viewer';
                    const stays = isNamed ? groupsOf(u, b).map((g) => g.name).join(', ') : '';
                    const path = `/boards/${b.id}/members/users/${u.id}`;
                    return (
                      <td key={b.id} data-place={p ?? undefined} data-editable={runs(b) && u.active || undefined} title={p === 'groupOwner' ? tr("{0}: {1} 그룹으로 {2} 보드의 오너", { 0: u.name, 1: groupsOf(u, b, 'owner').map((g) => g.name).join(', '), 2: b.name }) : p === 'group' ? tr("{0}: {1} 그룹으로 {2}에서 일함", { 0: u.name, 1: groupsOf(u, b, 'member').map((g) => g.name).join(', '), 2: b.name }) : p === 'groupViewer' ? tr("{0}: {1} 그룹으로 {2} 보드를 보기만 함", { 0: u.name, 1: groupsOf(u, b).map((g) => g.name).join(', '), 2: b.name }) : p ? `${u.name}: ${b.name} ${what[p]}${stays ? ` · ${tr("{0} 그룹에도 있음", { 0: stays })}` : ''}` : undefined}>
                        {runs(b) && u.active ? (
                          <Menu label={tr("{0}: {1} 권한", { 0: u.name, 1: b.name })} className="cell-pick" trigger={<>{mark || <Plus size={14} className="cell-add" />}{p && <Pencil size={12} className="cell-edit" />}</>}>
                            {(close) => {
                              const then = (f: () => void) => () => {
                                f();
                                close();
                              };
                              return (
                                <>
                                  <button disabled={p === 'owner'} onClick={then(() => action.mutate({ method: 'PUT', path, body: { role: 'owner' } }))}>
                                    <Tick on={p === 'owner'} />{tr(" 오너")}<small>{tr("보드를 관리하고 사람을 넣고 뺍니다")}</small>
                                  </button>
                                  <button disabled={p === 'member' || lastOwner} onClick={then(() => action.mutate({ method: 'PUT', path, body: { role: 'member' } }))}>
                                    <Tick on={p === 'member'} />{tr(" 멤버")}<small>{tr("보고 일합니다")}</small>
                                  </button>
                                  <button disabled={p === 'viewer' || lastOwner} onClick={then(() => action.mutate({ method: 'PUT', path, body: { role: 'viewer' } }))}>
                                    <Tick on={p === 'viewer'} />{tr(" 보기 전용")}<small>{tr("보고 댓글만 달고, 맡던 카드는 담당자가 없어집니다")}</small>
                                  </button>
                                  {isNamed && (
                                    <ConfirmButton disabled={lastOwner} confirmText={stays ? tr("이름으로만 빠지고 {0} 그룹으로 계속 봅니다", { 0: stays }) : tr("정말 빼기")} onConfirm={then(() => action.mutate({ method: 'DELETE', path }))}>
                                      <span className="tick" />{tr(" 빼기")}<small>{stays ? tr("{0} 그룹으로 계속 봅니다", { 0: stays }) : tr("맡던 카드는 담당자가 없어집니다")}</small>
                                    </ConfirmButton>
                                  )}
                                  {lastOwner && <p className="menu-note">{tr("오너가 한 명은 있어야 합니다. 다른 사람을 먼저 오너로 정해 주세요.")}</p>}
                                  {p === 'super' && <p className="menu-note">{tr("슈퍼관리자는 이름이 없어도 모든 보드를 봅니다.")}</p>}
                                  {(p === 'group' || p === 'groupViewer' || p === 'groupOwner') && <p className="menu-note">{tr("{0} 그룹으로 들어와 있습니다. 빼려면 그룹에서 빼거나 보드 공유에서 그룹을 빼 주세요.", { 0: groupsOf(u, b).map((g) => g.name).join(', ') })}</p>}
                                </>
                              );
                            }}
                          </Menu>
                        ) : (
                          mark
                        )}
                      </td>
                    );
                  })}
                </InvitationRow>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown !== null && <BoardMembersOf id={shown} me={me} onClose={() => setShown(null)} />}
    </InvitationMoves>
  );
}

/** The 보드 공유 of a board other than the one open. */
function BoardMembersOf({ id, me, onClose }: { id: number; me: User; onClose: () => void }) {
  const data = useBoard(id).data;
  return data ? <MembersDialog data={data} me={me} onClose={onClose} /> : null;
}

/** A link to join or to set a password again, to be copied and sent. */
export function LinkBox({ link }: { link: { title: string; url: string } }) {
  const copy = async () => {
    try {
      await copyText(link.url);
      toast(tr("링크를 복사했습니다."));
    } catch {
      // The clipboard is only available over HTTPS or on localhost.
      toast(tr("자동으로 복사할 수 없습니다. 링크를 직접 선택해 복사해 주세요."));
    }
  };
  return (
    <div className="invite-link">
      <p>{link.title}</p>
      <div>
        <input readOnly value={link.url} aria-label={link.title} onFocus={(e) => e.target.select()} />
        <button className="button" onClick={copy}>{tr("복사")}</button>
      </div>
    </div>
  );
}
const roleNames = messages(sourceRoles);
