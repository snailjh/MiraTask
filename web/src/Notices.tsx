import { t as tr, messages } from './i18n.ts';
import { Bell } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Notice, User } from '../../shared/types.ts';
import { api, queryClient, useNotices, useUsers } from './api.ts';
import { formatTime } from './format.ts';
import { MentionText } from './MentionText.tsx';
import { linkTo, navigate } from './router.ts';
import { notifyDesktop } from './desktopNotices.ts';
import { ring } from './sounds.ts';
import { Avatar, Dialog, toast } from './ui.tsx';

const WHAT = messages({ comment: '댓글에서 언급했습니다', body: '본문에서 언급했습니다', assigned: '담당자로 지정했습니다', reply: '내 요청에 답글을 남겼습니다', ready: '앞 단계를 끝냈습니다. 시작할 차례입니다' });
const NEWS = messages({ comment: '댓글에서 나를 언급했습니다.', body: '본문에서 나를 언급했습니다.', assigned: '카드의 담당자로 나를 지정했습니다.', reply: '카드에서 내 요청에 답글을 남겼습니다.', ready: '카드의 앞 단계를 끝냈습니다. 시작할 차례입니다.' });
const pathOf = (n: Notice) => `/b/${n.boardId}/${n.cardNumber}`;

/** Marks one notice as read, those about a card, or all of them. With `isDone` the user is also done with them. */
export async function readNotices(which: { id?: number; cardId?: number; isDone?: boolean } = {}) {
  await queryClient.cancelQueries({ queryKey: ['notices'] });
  queryClient.setQueryData<Notice[]>(['notices'], (old) =>
    old?.map((n) => (n.id === (which.id ?? n.id) && n.cardId === (which.cardId ?? n.cardId) ? { ...n, isRead: true, isDone: n.isDone || !!which.isDone } : n)),
  );
  await api('POST', '/notices/read', which).catch((e) => toast(e.message));
  await queryClient.invalidateQueries({ queryKey: ['notices'] });
}

/** Those the user is not done with have a button to put them away. */
/** Who did what, in the word order of the language, with the name in bold. */
function who(name: string, what: string) {
  const [before, after] = tr("{0}님이 {1}", { 0: '\u0000', 1: what }).split('\u0000');
  return <>{before}<strong>{name}</strong>{after}</>;
}

export function NoticeList({ notices, me, onOpen }: { notices: Notice[]; me: User; onOpen?: () => void }) {
  const users = useUsers().data ?? [];
  return (
    <ul className="notice-list">
      {notices.map((n) => {
        const actor = users.find((u) => u.id === n.actorId);
        return (
          <li key={n.id}>
            <a {...linkTo(pathOf(n), onOpen)}>
              {actor ? <Avatar user={actor} size={28} /> : <span />}
              <span className="notice-text">
                <span>{who(actor?.name ?? tr("알 수 없음"), WHAT[n.kind])}</span>
                {n.text && <span className="notice-quote"><MentionText text={n.text} users={users} me={me} /></span>}
                <small>{n.boardName} · #{n.cardNumber} {n.cardTitle} · {formatTime(n.createdAt)}</small>
              </span>
            </a>
            {!n.isDone && (
              <button
                className="button small"
                onClick={(e) => {
                  const row = e.currentTarget.closest('li')!;
                  (row.nextElementSibling ?? row.previousElementSibling)?.querySelector('button')?.focus(); // this one goes away
                  void readNotices({ id: n.id, isDone: true });
                }}
              >{tr("확인")}</button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What is new stays here until it is confirmed or its card is opened. The rest is folded away below. */
export function NoticesDialog({ me, onClose }: { me: User; onClose: () => void }) {
  const notices = useNotices().data ?? [];
  const unread = notices.filter((n) => !n.isRead);
  const past = notices.filter((n) => n.isRead);
  return (
    <Dialog label={tr("알림")} className="side-panel notice-dialog" onClose={onClose}>
      <header>
        <h2><Bell size={18} aria-hidden="true" />{tr("알림")}</h2>
        {unread.length > 1 && <button className="button small" onClick={() => void readNotices({ isDone: true })}>{tr("모두 확인")}</button>}
      </header>
      {unread.length ? (
        <NoticeList notices={unread} me={me} onOpen={onClose} />
      ) : (
        <p className="muted">{tr("새 알림이 없습니다. 누가 @로 나를 언급하거나, 담당자로 지정하거나, 내 요청에 답글을 남기면 여기에 나옵니다.")}</p>
      )}
      {past.length > 0 && (
        <details>
          <summary>{tr("지난 알림 보기")}</summary>
          <NoticeList notices={past} me={me} onOpen={onClose} />
        </details>
      )}
    </Dialog>
  );
}

/** Announces new notices, and counts the unread ones in the title of the browser tab. */
export function useNoticeAlerts() {
  const notices = useNotices().data;
  const users = useUsers().data;
  const latest = useRef<number | null>(null); // null until the first load, which is not news
  useEffect(() => {
    if (!notices || !users) return;
    const unread = notices.filter((n) => !n.isRead);
    document.title = unread.length ? `(${unread.length}) Mira Task` : 'Mira Task';
    const known = latest.current;
    latest.current = Math.max(known ?? 0, notices[0]?.id ?? 0);
    if (known === null) return;
    const news = unread.filter((n) => n.id > known);
    // A bell for a mention, once for those that came in together.
    const mention = news.find((n) => n.kind === 'comment' || n.kind === 'body');
    if (mention) ring('mention', `notice-${mention.id}`);
    if (news.length > 3) {
      toast(tr("새 알림이 {0}개 있습니다.", { 0: news.length }));
      notifyDesktop({ title: tr("새 알림이 {0}개 있습니다.", { 0: news.length }), tag: `notices-${latest.current}` });
    } else {
      for (const n of news) {
        const name = users.find((u) => u.id === n.actorId)?.name ?? tr("알 수 없음");
        toast(tr("{0}님이 #{1} {2} {3}", { 0: name, 1: n.cardNumber, 2: n.cardTitle, 3: NEWS[n.kind] }), pathOf(n));
        notifyDesktop({
          title: tr("{0}님이 {1}", { 0: name, 1: WHAT[n.kind] }),
          body: `#${n.cardNumber} ${n.cardTitle}${n.text ? `\n${n.text}` : ''}`,
          tag: `notice-${n.id}`,
          onClick: () => navigate(pathOf(n)),
        });
      }
    }
  }, [notices, users]);
  useEffect(() => () => void (document.title = 'Mira Task'), []);
}
