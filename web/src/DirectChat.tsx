import { getLanguage, t as tr } from './i18n.ts';
import { notifyDesktop } from './desktopNotices.ts';
import { ring } from './sounds.ts';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, LinkHorizontal, MessageCircle, Minus, Plus, X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DirectChat, DirectChatView, DirectMessage } from '../../shared/directChat.ts';
import type { User } from '../../shared/types.ts';
import { api, queryClient, useMe, useUsers } from './api.ts';
import { MiraRoom } from './lazyParts.tsx';
import { ChatContext, useChat } from './chatLaunch.ts';
import { useOnline } from './presence.ts';
import { Avatar, ConfirmButton, Dialog, toast } from './ui.tsx';
import { MessageComposer } from './MessageComposer.tsx';
import { follow } from './router.ts';
import { miraFace } from './livenote/mira.ts';
import { randomId } from './randomId.ts';

const CHAT_NOTICE = '임시 대화입니다. 숨기기는 대화를 유지하며, 대화 종료는 양쪽 내용을 삭제합니다. 요청은 2분, 대화는 마지막 메시지 후 30분이 지나면 종료됩니다. 서버 재시작 시에도 삭제됩니다.';

/** Mira's conversation, above those with people: always there, and not one of theirs, kept in the browser instead. */
const MIRA = 'mira';

/** Mira's face, as one in the chat. */
export function MiraFace({ size }: { size: number }) {
  const face = useRef<HTMLSpanElement>(null);
  useEffect(() => { face.current!.replaceChildren(miraFace({ expression: 'idle' })); }, []);
  return <span ref={face} className="mira-avatar" style={{ width: size, height: size }} aria-hidden="true" />;
}

/** The chat, on the strip: with Mira, who is always there, and with people. */
export function DirectChatButton() {
  const chat = useChat();
  if (!chat) return null;
  return <button className="strip-tab neutral strip-chat" aria-label={chat.unread ? tr("채팅 · 새 소식 ") + chat.unread + tr("개") : tr("채팅")} data-tip={tr("채팅")}
    aria-expanded={chat?.open} aria-current={chat?.open ? 'true' : undefined} onClick={() => chat?.toggle()}>
    <MessageCircle size={18} />{!!chat?.unread && <span className="chat-unread">{chat.unread > 99 ? '99+' : chat.unread}</span>}
  </button>;
}

export function DirectChatProvider({ me, children }: { me: User; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [selected, select] = useState<string | null>(null);
  const [choice, choose] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [seen, setSeen] = useState<Record<string, number>>({});
  const reading = useRef(new Set<string>());
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [notification, setNotification] = useState(0);
  const received = useRef<Set<string> | null>(null);
  const [pageNotices, setPageNotices] = useState<Record<string, string>>({});
  const handledPages = useRef<Set<string> | null>(null);
  const pageRequest = useRef(0);
  const mounted = useRef(true);
  const dock = useRef<HTMLElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previous = useRef(new Set<string>());
  const roomsQuery = useQuery({
    queryKey: ['direct-chats'],
    queryFn: () => api<DirectChatView[]>('GET', '/direct-chats'),
    refetchInterval: 15_000,
    // Also behind other windows and in a hidden tab, which no longer hears events: a message is told of there too.
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
  const users = useUsers().data ?? [];
  const rooms = roomsQuery.data ?? [];
  const latestRooms = useRef(rooms);
  latestRooms.current = rooms;
  const room = rooms.find((item) => item.id === selected);
  const unread = rooms.reduce((count, item) => count + (
    item.state === 'pending' ? Number(item.to === me.id && !item.requestSeen && seen[item.id] === undefined) :
      item.messages.slice(Math.max(item.readCount, seen[item.id] ?? 0)).filter((message) => message.senderId !== me.id).length), 0);
  useEffect(() => {
    const changed = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  useEffect(() => {
    if (!roomsQuery.data) return;
    const next = new Set(rooms.flatMap((item) => [
      ...(item.to === me.id && item.state === 'pending' ? ['request-' + item.id] : []),
      ...item.messages.filter((message) => message.senderId !== me.id).map((message) => 'message-' + message.id),
    ]));
    if (received.current && [...next].some((id) => !received.current!.has(id))) {
      setNotification((n) => n + 1);
      for (const item of rooms) {
        const other = users.find((u) => u.id === (item.from === me.id ? item.to : item.from))?.name ?? tr("알 수 없음");
        const open = () => { select(item.id); reveal(); };
        if (item.to === me.id && item.state === 'pending' && !received.current.has('request-' + item.id)) {
          notifyDesktop({ title: tr("{0}님이 대화를 요청했습니다.", { 0: other }), tag: 'request-' + item.id, onClick: open });
          ring('request', 'request-' + item.id);
        }
        for (const message of item.messages) {
          if (message.senderId === me.id || received.current.has('message-' + message.id)) continue;
          notifyDesktop({ title: tr("{0}님의 메시지", { 0: other }), body: message.text, tag: 'message-' + message.id, onClick: open });
          ring('message', 'message-' + message.id);
        }
      }
    }
    received.current = next;
  }, [roomsQuery.data, me.id]);
  const reveal = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setClosing(false);
    if (!open) restore.current = document.activeElement as HTMLElement;
    setOpen(true);
    // Native dialogs are in the top layer, so close their user lists before showing the dock.
    for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.querySelector<HTMLButtonElement>('.dialog-close')?.click();
  };
  /** Who is new is met by Mira, the first time they log in. */
  const greet = useMe().data?.greet;
  useEffect(() => {
    if (!greet) return;
    select(MIRA);
    reveal();
    void api('POST', '/me/greeted').then(() => queryClient.invalidateQueries({ queryKey: ['me'] }), () => {});
  }, [greet]);
  const close = () => {
    if (closing) return;
    setClosing(true);
    closeTimer.current = setTimeout(() => {
      setOpen(false);
      setClosing(false);
      restore.current?.isConnected && restore.current.focus();
    }, 200);
  };
  const act = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ['direct-chats'] });
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };
  const start = (user: User) => {
    choose(null);
    if (user.id === me.id || user.isAgent || !user.active) return;
    reveal();
    void act(async () => {
      const created = await api<DirectChat>('POST', '/direct-chats', { userId: user.id });
      select(created.id);
    });
  };
  useEffect(() => {
    if (open && !closing) {
      dock.current?.focus();
    }
  }, [open]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pageRequest.current++; if (closeTimer.current) clearTimeout(closeTimer.current); };
  }, []);
  const openPage = async (item: DirectChat, message: DirectMessage) => {
    const request = ++pageRequest.current;
    // A late response must not replace a newer shared page or its notice.
    const isCurrent = () => mounted.current && request === pageRequest.current &&
      latestRooms.current.some((room) => room.id === item.id && room.messages.some((entry) => entry.id === message.id));
    let notice = '';
    try {
      const url = new URL(message.page!, location.origin);
      if (url.origin !== location.origin) {
        notice = tr("다른 사이트의 주소는 자동으로 열 수 없습니다.");
      } else {
        const result = await api<{ allowed: boolean; path: string | null }>('GET', '/direct-chats/' + item.id + '/messages/' + message.id + '/page');
        if (!isCurrent()) return;
        if (result.allowed && result.path) {
          follow(result.path);
          return;
        }
        notice = tr("이 페이지를 볼 권한이 없습니다. 보드 오너에게 접근 권한을 요청해 주세요.");
      }
    } catch {
      notice = tr("공유된 페이지를 열지 못했습니다. 페이지가 삭제되었거나 대화가 종료됐을 수 있습니다.");
    }
    if (!isCurrent()) return;
    setPageNotices((old) => ({ ...old, [message.id]: notice }));
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setClosing(false);
    setOpen(true);
    select(item.id);
    toast(tr("미라 · ") + notice);
  };
  useEffect(() => {
    if (!roomsQuery.data) return;
    const pages = rooms.flatMap((item) => item.messages.filter((message) => message.page).map((message) => ({ item, message })))
      .sort((a, b) => a.message.at - b.message.at);
    // Reopening the app must not navigate again for old shared pages.
    if (!handledPages.current) {
      handledPages.current = new Set(pages.map(({ message }) => message.id));
      return;
    }
    for (const { item, message } of pages) {
      if (handledPages.current.has(message.id)) continue;
      handledPages.current.add(message.id);
      if (message.senderId !== me.id && item.state === 'active') void openPage(item, message);
    }
  }, [roomsQuery.data]);
  useEffect(() => {
    const next = new Set(rooms.map((item) => item.id));
    for (const item of rooms) if (item.to === me.id && item.state === 'pending' && !item.requestSeen && !previous.current.has(item.id)) {
      const user = users.find((user) => user.id === item.from);
      toast((user?.name ?? tr("사용자")) + tr("님이 채팅을 요청했습니다. 가운데 띠의 채팅 버튼에서 확인하세요."));
    }
    if (selected && previous.current.has(selected) && !next.has(selected)) {
      select(null);
      toast(tr("대화가 종료되어 내용이 삭제되었습니다."));
    }
    previous.current = next;
  }, [roomsQuery.data]);
  useEffect(() => {
    if (!open || closing || !visible || !room) return;
    const count = room.messages.length;
    setSeen((old) => (old[room.id] ?? -1) >= count ? old : { ...old, [room.id]: count });
    if ((room.requestSeen && room.readCount >= count) || reading.current.has(room.id)) return;
    reading.current.add(room.id);
    void api('POST', `/direct-chats/${room.id}/read`, { messageId: room.messages.at(-1)?.id ?? null })
      .then(() => {
        reading.current.delete(room.id);
        return queryClient.invalidateQueries({ queryKey: ['direct-chats'] });
      })
      .catch(() => { reading.current.delete(room.id); }); // The next visible refresh retries.
  }, [open, closing, visible, room, roomsQuery.dataUpdatedAt]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      // Not a menu that Mira showed open on the page, which Escape closes there.
      const at = document.activeElement;
      if (at && at !== document.body && !dock.current?.contains(at)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) close();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, closing]);
  const other = room && users.find((user) => user.id === (room.from === me.id ? room.to : room.from));
  return <ChatContext.Provider value={{ meId: me.id, choose, start, open, hasChats: rooms.length > 0, unread, notification, toggle: () => {
    if (open) return close();
    if (!selected && !rooms.length) select(MIRA); // nobody else to talk with
    reveal();
  } }}>
    <div className="chat-host" data-chat-open={open || undefined}>
      {children}
      {open && <aside ref={dock} className="direct-chat-dock" aria-label={tr("실시간 채팅")} tabIndex={-1} data-closing={closing || undefined}>
        <header>
          {selected && <button className="icon-button" aria-label={tr("대화 목록")} onClick={() => { select(null); setError(''); }}><ChevronLeft size={18} /></button>}
          <h2>{selected === MIRA ? <><MiraFace size={24} />{tr("미라")}</> : other ? <><Avatar user={other} size={24} />{other.name}</> : <><MessageCircle size={18} />{tr("채팅")}</>}</h2>
          <button className="icon-button" aria-label={tr("채팅 숨기기")} title={tr("대화는 유지하고 숨기기 (Esc)")} onClick={close}><X size={18} /></button>
        </header>
        {error && <p className="form-error" role="alert">{error}</p>}
        {roomsQuery.error && <p className="form-error" role="alert">{tr("대화를 불러오지 못했습니다. ")}<button className="link" onClick={() => void roomsQuery.refetch()}>{tr("다시 시도")}</button></p>}
        {selected === MIRA ? <Suspense fallback={null}><MiraRoom me={me} /></Suspense>
          : room && other ? <Conversation key={room.id} room={room} other={other} me={me} busy={busy} act={act} pageNotices={pageNotices} openPage={(message) => void openPage(room, message)} />
          : <div className="direct-chat-list">
            <button className="direct-chat-with-mira" onClick={() => { select(MIRA); setError(''); }}>
              <MiraFace size={32} />
              <span><strong>{tr("미라")}</strong><small>{tr("사용법도, 이 보드의 일도 물어보세요")}</small></span>
            </button>
            <p className="muted">{tr("온라인 사용자 프로필을 더블클릭하면 대화를 요청합니다. 모바일에서는 프로필을 누른 뒤 ‘채팅하기’를 선택하세요.")}</p>
            {rooms.map((item) => {
              const user = users.find((user) => user.id === (item.from === me.id ? item.to : item.from));
              return user && <button key={item.id} onClick={() => { select(item.id); setError(''); }}>
                <Avatar user={user} size={32} />
                <span><strong>{user.name}</strong><small>{item.state === 'pending' ? item.to === me.id ? tr("채팅 요청 · 수락 대기") : tr("상대방의 수락을 기다립니다") : tr("대화 중")}</small></span>
                {item.to === me.id && item.state === 'pending' && <span className="chat-unread">{tr("채팅 요청")}</span>}
              </button>;
            })}
            {!rooms.length && <p className="direct-chat-empty"><MessageCircle size={32} />{tr("진행 중인 대화가 없습니다.")}</p>}
          </div>}
      </aside>}
      {choice && <Dialog label={tr("채팅하기")} onClose={() => choose(null)}>
        <h2>{choice.name}</h2>
        <p>{tr("온라인 사용자에게 임시 1대1 대화를 요청합니다.")}</p>
        <button className="button primary" onClick={() => start(choice)}><MessageCircle size={16} />{tr("채팅하기")}</button>
      </Dialog>}
    </div>
  </ChatContext.Provider>;
}

function Conversation({ room, other, me, busy, act, pageNotices, openPage }: {
  room: DirectChat; other: User; me: User; busy: boolean; act: (action: () => Promise<unknown>) => Promise<void>;
  pageNotices: Record<string, string>; openPage: (message: DirectMessage) => void;
}) {
  const online = useOnline(other.id);
  const selfOnline = useOnline(me.id);
  const [text, setText] = useState('');
  const pending = useRef<{ text: string; id: string } | null>(null);
  const sharing = useRef<{ page: string; id: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [room.messages.length]);
  const canSend = online && selfOnline && room.state === 'active';
  return <div className="direct-conversation">
    {room.state === 'pending' ? <div className="direct-chat-request">
      <p className="direct-chat-system">{tr(CHAT_NOTICE)}</p>
      <p>{room.to === me.id ? other.name + tr("님이 대화를 요청했습니다.") : tr("상대방이 수락하면 대화할 수 있습니다.")}</p>
      {room.to === me.id && <div>
        <button className="button primary" disabled={busy} onClick={() => void act(() => api('POST', '/direct-chats/' + room.id + '/accept'))}>{tr("수락")}</button>
        <button className="button" disabled={busy} onClick={() => void act(() => api('DELETE', '/direct-chats/' + room.id))}>{tr("거절")}</button>
      </div>}
    </div> : <>
      <ol className="direct-chat-messages" aria-label={tr("대화 내용")} aria-live="polite" aria-relevant="additions">
        <li className="direct-chat-system"><p>{tr(CHAT_NOTICE)}</p></li>
        {room.messages.map((message) => <li className="direct-chat-message" key={message.id} data-mine={message.senderId === me.id || undefined}>
          <Avatar user={message.senderId === me.id ? me : other} size={28} />
          <div className="direct-chat-message-body">
            <div className="direct-chat-bubble"><p>{message.text}</p>
              {message.page && <a href={message.page} className="direct-chat-page" title={message.page} onClick={(e) => { e.preventDefault(); openPage(message); }}><LinkHorizontal size={14} />{tr("공유 페이지 열기")}</a>}
            </div>
            <time dateTime={new Date(message.at).toISOString()}>{new Date(message.at).toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit' })}</time>
            {pageNotices[message.id] && <MiraPageNotice text={pageNotices[message.id]} />}
          </div>
        </li>)}
        {!room.messages.length && <li className="muted">{tr("대화가 시작되었습니다.")}</li>}
        <li className="chat-scroll-end"><div ref={end} /></li>
      </ol>
      <form className="direct-chat-compose" onSubmit={(e) => {
        e.preventDefault();
        if (!canSend || busy || !text.trim()) return;
        const sent = text;
        if (pending.current?.text !== sent) pending.current = { text: sent, id: randomId() };
        const clientId = pending.current.id;
        void act(async () => {
          await api('POST', '/direct-chats/' + room.id + '/messages', { text: sent, clientId });
          pending.current = null;
          setText('');
        });
      }}>
        <MessageComposer label={tr("메시지 보내기")} busy={busy} disabled={!canSend || !text.trim()}>
        <textarea aria-label={tr("채팅 메시지")} placeholder={canSend ? tr("메시지를 입력하세요") : tr("상대방의 재접속을 기다립니다")} maxLength={2000} value={text} disabled={!canSend}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
          }} />
        </MessageComposer>
      </form>
    </>}
    <div className="direct-chat-actions">
      <button className="quiet" disabled={busy || !canSend} onClick={() => {
        const page = location.href;
        if (sharing.current?.page !== page) sharing.current = { page, id: randomId() };
        const clientId = sharing.current.id;
        void act(async () => {
          await api('POST', '/direct-chats/' + room.id + '/messages', { text: tr("페이지 공유"), page, clientId });
          sharing.current = null;
        });
      }}><Plus size={14} />{tr("페이지 공유")}</button>
      <ConfirmButton className="quiet danger" confirmText={tr("양쪽 대화 삭제")} disabled={busy}
        onConfirm={() => act(() => api('DELETE', '/direct-chats/' + room.id))}><Minus size={14} />{tr("대화 종료")}</ConfirmButton>
    </div>
  </div>;
}

function MiraPageNotice({ text }: { text: string }) {
  const face = useRef<HTMLSpanElement>(null);
  useEffect(() => { face.current!.replaceChildren(miraFace({ expression: 'conflict' })); }, []);
  return <div className="direct-chat-mira" role="status" aria-label={tr("미라 안내")}>
    <span ref={face} aria-hidden="true" /><p>{text}</p>
  </div>;
}
