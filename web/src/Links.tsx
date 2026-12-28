import { t as tr } from './i18n.ts';
import { Globe, Grip, Pencil, Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { isAdmin, isSuper, type SystemLink, type User } from '../../shared/types.ts';
import { useAction, useLinks } from './api.ts';
import { ConfirmButton, Menu } from './ui.tsx';

/** What was typed, as an address: one without its http:// or https:// gets https://. */
const asAddress = (typed: string) => (/^[a-z][a-z\d+.-]*:\/\//i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`);

/**
 * Links to the other systems of the company, left of the logo, for everyone on the team but who is from outside it.
 * Each admin keeps their own there: a 슈퍼관리자 for the whole team, a 서브관리자 for who they brought in.
 */
export function Links({ me }: { me: User }) {
  const links = useLinks(!me.isGuest);
  if (me.isGuest) return null;
  return (
    <Menu label={tr("즐겨찾기")} tip={tr("즐겨찾기")} className="icon-button launcher" trigger={<Grip size={18} />}>
      {(close) => <LinkPanel me={me} links={links.data ?? []} isLoading={links.isPending} close={close} />}
    </Menu>
  );
}

interface Group {
  key: string;
  title: string;
  /** Who sees what is added there, for who adds it. */
  note?: string;
  links: SystemLink[];
  isMine: boolean;
}

/** The links by whose they are: the whole team's first, then the viewer's own, then those of others. */
function groupsOf(me: User, links: SystemLink[]): Group[] {
  const groups: Group[] = [];
  const groupOf = (l: Pick<SystemLink, 'isTeamWide' | 'ownerId' | 'ownerName'>) => {
    const key = l.isTeamWide ? 'team' : `admin-${l.ownerId}`;
    let group = groups.find((g) => g.key === key);
    if (!group) {
      const isMine = l.ownerId === me.id || (l.isTeamWide && isSuper(me));
      group = l.isTeamWide
        ? { key, title: tr("팀 전체"), note: isSuper(me) ? tr("팀원 모두에게 보입니다") : undefined, links: [], isMine }
        : { key, title: l.ownerId === me.id ? tr("내 팀") : tr("{0}님 팀", { 0: l.ownerName }), note: l.ownerId === me.id ? tr("나와 내가 데려온 사람에게 보입니다") : undefined, links: [], isMine };
      groups.push(group);
    }
    return group;
  };
  // Where the viewer adds theirs, even before there is any.
  if (isAdmin(me)) groupOf({ isTeamWide: isSuper(me), ownerId: me.id, ownerName: me.name });
  for (const l of links) groupOf(l).links.push(l);
  const rank = (g: Group) => (g.key === 'team' ? 0 : g.isMine ? 1 : 2);
  return groups.sort((a, b) => rank(a) - rank(b));
}

function LinkPanel({ me, links, isLoading, close }: { me: User; links: SystemLink[]; isLoading: boolean; close: () => void }) {
  const [editing, edit] = useState<SystemLink | 'new' | null>(null);
  if (editing) return <LinkForm link={editing === 'new' ? null : editing} onDone={() => edit(null)} />;
  const groups = groupsOf(me, links);
  // One group of someone else's is all there is: its name says nothing that 즐겨찾기 does not.
  const isPlain = groups.length === 1 && !groups[0].isMine;
  return (
    <div className="link-panel">
      {isPlain && <p className="link-head">{tr("즐겨찾기")}</p>}
      {!groups.length && !isLoading && <p className="muted link-empty">{tr("아직 등록된 링크가 없습니다. 서브관리자나 슈퍼관리자가 등록합니다.")}</p>}
      {groups.map((g) => (
        <section key={g.key} className="link-group" aria-label={isPlain ? tr("즐겨찾기") : g.title}>
          {!isPlain && (
            <p className="link-head">
              {g.title}
              {g.note && <small>{g.note}</small>}
            </p>
          )}
          <ul className="link-list">
            {g.links.map((l) => (
              <li key={l.id}>
                <a href={l.url} target="_blank" rel="noopener noreferrer" title={l.url} onClick={close}>
                  <LinkIcon link={l} />
                  <span>{l.name}</span>
                </a>
                {l.canEdit && (
                  <button type="button" className="icon-button link-edit" aria-label={tr("{0} 고치기", { 0: l.name })} data-tip={tr("고치기")} onClick={() => edit(l)}>
                    <Pencil size={12} />
                  </button>
                )}
              </li>
            ))}
            {g.isMine && (
              <li>
                <button type="button" className="link-add" onClick={() => edit('new')}>
                  <Plus className="link-icon" size={16} aria-hidden="true" />
                  <span>{tr("링크 추가")}</span>
                </button>
              </li>
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The page's image policy allows same-origin favicons. */
function LinkIcon({ link }: { link: SystemLink }) {
  const [failedFor, fail] = useState<string | null>(null);
  const url = URL.canParse(link.url) ? new URL(link.url) : null;
  const icon = url?.origin === window.location.origin ? new URL('/favicon.ico', url).href : null;
  return icon && failedFor !== icon
    ? <img className="link-icon" src={icon} alt="" onError={() => fail(icon)} />
    : <Globe className="link-icon" size={16} aria-hidden="true" />;
}

function LinkForm({ link, onDone }: { link: SystemLink | null; onDone: () => void }) {
  const action = useAction();
  const [name, setName] = useState(link?.name ?? '');
  const [url, setUrl] = useState(link?.url ?? '');
  const save = (e: FormEvent) => {
    e.preventDefault();
    const body = { name: name.trim(), url: asAddress(url) };
    void action.mutateAsync(link ? { method: 'PATCH', path: `/links/${link.id}`, body } : { method: 'POST', path: '/links', body }).then(onDone, () => {});
  };
  return (
    <form className="link-panel link-form" onSubmit={save}>
      <p className="link-head">{link ? tr("링크 고치기") : tr("링크 추가")}</p>
      <label>{tr("이름 ")}<input autoFocus maxLength={40} placeholder={tr("예: 그룹웨어")} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>{tr("주소 ")}<input maxLength={2000} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <div className="link-actions">
        {link && (
          <ConfirmButton className="button small danger" confirmText={tr("정말 삭제")} disabled={action.isPending} onConfirm={() => action.mutateAsync({ method: 'DELETE', path: `/links/${link.id}` }).then(onDone, () => {})}>{tr("삭제")}</ConfirmButton>
        )}
        <span />
        <button type="button" className="button small" disabled={action.isPending} onClick={onDone}>{tr("취소")}</button>
        <button className="button small primary" disabled={action.isPending || !name.trim() || !url.trim()}>
          {action.isPending ? tr("저장 중…") : tr("저장")}
        </button>
      </div>
    </form>
  );
}
