import { t as tr, getLanguage, subscribeLanguage } from './i18n.ts';
import { TranslationActivity } from './ContentTranslation.tsx';
import { Bell, CalendarDays, CircleQuestionMark, LogOut, Search, Settings, UserRound, Users } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { isAdmin as isAdminRole, isSuper as isSuperRole, type Me, type User } from '../../shared/types.ts';
import { api, isLowOnSpace, queryClient, useAction, useBackups, useBoards, useHolidays, useLiveUpdates, useMe, useNotices, useStorage, useTutorial, useUpdate } from './api.ts';
import { AuthScreen, InviteScreen } from './Auth.tsx';
import { AnnouncementBars } from './Announcement.tsx';
import { backupTrouble } from './backupTrouble.ts';
import { AccountDialog, AdminDialog, HelpDialog, TeamDialog } from './lazyParts.tsx';
import { BoardView } from './BoardView.tsx';
import { CalendarView } from './CalendarView.tsx';
import { DirectChatProvider } from './DirectChat.tsx';
import { TutorialBar } from './Tutorial.tsx';
import { NoticesDialog, useNoticeAlerts } from './Notices.tsx';
import { Links } from './Links.tsx';
import { Logo } from './Logo.tsx';
import { BoardPicker, inListOrder } from './Pickers.tsx';
import { Templates } from './ProcessView.tsx';
import { cardPath, linkTo, navigate, useRoute } from './router.ts';
import { SearchDialog } from './SearchDialog.tsx';
import { adopt } from './settings.ts';
import './theme.ts';
import { Avatar, Menu, toast } from './ui.tsx';
import { Guard } from './Guard.tsx';
import { prepareDiagrams } from './livenote/diagram.ts';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const LAST_BOARD = 'mira.lastBoard';

/**
 * The first stop of Tab: past the top bar to what the page is about, the first card of a board when there is one, so
 * that it does not take a dozen presses to get there.
 */
const skipToMain = (e: { preventDefault: () => void }) => {
  e.preventDefault();
  const main = document.getElementById('main');
  const first = main?.querySelector<HTMLElement>('li.card[tabindex], .docs-tree a, .panel-body a, .panel-body button, input, textarea');
  (first ?? main)?.focus();
};

export function App() {
  useSyncExternalStore(subscribeLanguage, getLanguage);
  const route = useRoute();
  const me = useMe();
  // What who has logged in chose, on any computer.
  const [userId, settings] = [me.data?.user?.id, me.data?.settings];
  useLayoutEffect(() => {
    if (userId && settings) adopt(userId, settings);
  }, [userId, settings]);

  if (route.page === 'invite') return <InviteScreen token={route.token} sso={me.data?.sso} />;
  if (me.isPending) return null;
  if (!me.data) {
    return (
      <div className="center-message">
        <p>{me.error?.message}</p>
        <button className="button" onClick={() => void me.refetch()}>{tr("다시 시도")}</button>
      </div>
    );
  }
  if (!me.data.user) {
    return (
      <>
        <AnnouncementBars announcements={me.data.announcements} isLoggedIn={false} />
        <AuthScreen mode={me.data.needsSetup ? 'setup' : 'login'} canMailPassword={me.data.canMailPassword} sso={me.data.sso} />
      </>
    );
  }
  return <DirectChatProvider key={me.data.user.id} me={me.data.user}><Shell user={me.data.user} /></DirectChatProvider>;
}

function Shell({ user }: { user: User }) {
  useLiveUpdates();
  // Before the boards, as dates of processes are worked out with them.
  const holidays = useHolidays();
  useNoticeAlerts();
  const route = useRoute();
  const boards = useBoards();
  const tutorial = useTutorial();
  const unread = useNotices().data?.filter((n) => !n.isRead).length;
  const action = useAction();
  const [adminOpen, setAdminOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const boardId = route.page === 'board' ? route.boardId : null;
  // The start page is the board used last, or else the 시작하기 one of who is new, or else the one that everyone has.
  const last = boardId ?? Number(localStorage.getItem(LAST_BOARD));
  const listed = boards.data && inListOrder(boards.data);
  const home = listed?.find((b) => b.id === last) ?? (tutorial.data?.state === 'on' ? listed?.find((b) => b.isTutorial) : undefined) ?? listed?.[0];
  const homePath = home ? `/b/${home.id}` : '/';
  // A card on someone else's own board is shown beside the user's own one.
  const own = listed?.find((b) => b.isPersonal);
  const guestPath = route.page === 'board' && !route.fromId && route.cardNumber && own && !listed?.some((b) => b.id === boardId)
    ? cardPath(own.id, route.cardNumber, route.boardId) + (route.cardPage ? `/${route.cardPage}` : '')
    : null;

  useEffect(prepareDiagrams, []);

  useEffect(() => {
    if (boardId && !guestPath) localStorage.setItem(LAST_BOARD, String(boardId));
    if (guestPath) navigate(guestPath, { replace: true });
  }, [boardId, guestPath]);

  useEffect(() => {
    if ((route.page !== 'home' && route.page !== 'calendar') || !boards.data || tutorial.isPending || homePath === '/') return;
    if (route.page === 'calendar') setCalendarOpen(true);
    navigate(homePath, { replace: true });
  }, [route.page, boards.data, tutorial.isPending]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // `code`, because `key` is a Hangul letter while typing Korean.
      if (e.code !== 'KeyK' || !(IS_MAC ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!document.querySelector('dialog[open]')) setSearchOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Not right after the server was started for the first time, when there is none yet.
  // An admin who has to set up two-step login first does no admin work till then, and is told so.
  const needsOtp = !!useMe().data?.needsOtp;
  const announcements = useMe().data?.announcements;
  // Backups and the disk are for 슈퍼관리자s to see to.
  const isSuper = isSuperRole(user) && !needsOtp;
  const storage = useStorage(isSuper).data;
  const backups = useBackups(isSuper).data;
  const hasTrouble = needsOtp || backups?.some((p) => (p.error || p.last) && backupTrouble(p)) || (storage && isLowOnSpace(storage));
  const trouble = needsOtp ? tr("관리: 2단계 인증을 켜야 합니다") : tr("관리: 확인할 것이 있습니다");
  // A new release, which the 슈퍼관리자 is told of once in this browser, and which the gear shows until it is put in place.
  const update = useUpdate(isSuper).data;
  const news = update?.isNewer && update.latest ? update.latest.version : null;
  useEffect(() => {
    if (!news || localStorage.getItem('mira-update-told') === news) return;
    localStorage.setItem('mira-update-told', news);
    toast(tr("Mira Task {0}이(가) 나왔습니다. 관리 › 업데이트에서 업데이트합니다.", { 0: news }));
  }, [news]);
  const adminTip = hasTrouble ? trouble : news ? tr("관리: 새 버전 {0}이(가) 나왔습니다", { 0: news }) : tr("관리");
  const [accountTab, setAccountTab] = useState<'security' | undefined>();

  const logout = async () => {
    await action.mutateAsync({ method: 'POST', path: '/logout' });
    // The login screen at once, as the server answers now, and not an empty page while the page is loaded anew behind
    // it, so that nothing of the account stays in it.
    const out = await api<Me>('GET', '/me').catch(() => null);
    queryClient.clear();
    if (out) queryClient.setQueryData(['me'], out);
    location.assign('/');
  };

  if (holidays.isPending) return null;
  return (
    <div className="shell">
      <a className="skip-link" href="#main" onClick={skipToMain}>{tr("본문 바로가기")}</a>
      <header className="topbar">
        <Links me={user} />
        <p className="brand">
          <a {...linkTo(homePath)} title={tr("홈으로")} aria-label={tr("Mira Task 홈으로")}><Logo /> <span className="brand-name">Mira Task</span></a>
        </p>
        {boards.data && <BoardPicker openId={boardId} homePath={homePath} mayCreate={isAdminRole(user)} />}
        <TutorialBar
          openBoardId={boardId}
          onTidy={() => {
            // Not 팀원, where the last mission of an admin leaves a link to hand on.
            for (const close of [setAdminOpen, setAccountOpen, setSearchOpen, setNoticesOpen, setCalendarOpen, setHelpOpen]) close(false);
          }}
        />
        <div className="top-end">
          <TranslationActivity />
          <button className="search-field" aria-label={tr("검색")} aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'} onClick={() => setSearchOpen(true)}>
            <Search size={16} />
            <span>{tr("검색")}</span>
            <kbd>{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <hr />
          <button className="bell" data-unread={unread || undefined} aria-label={unread ? tr("확인하지 않은 알림 {0}개", { 0: unread }) : tr("알림")} data-tip={unread ? tr("확인하지 않은 알림 {0}개", { 0: unread }) : tr("알림")} onClick={() => setNoticesOpen(true)}>
            <Bell size={18} />
            {!!unread && <b className="count is-new">{unread > 99 ? '99+' : unread}</b>}
          </button>
          <button type="button" aria-label={tr("내 일정")} aria-haspopup="dialog" data-tip={tr("내 일정")} onClick={() => setCalendarOpen(true)}>
            <CalendarDays size={18} />
          </button>
          <hr />
          <button aria-label={tr("팀원")} data-tip={tr("팀원")} onClick={() => setTeamOpen(true)}>
            <Users size={18} />
          </button>
          {isAdminRole(user) && (
            <button className="bell" data-trouble={hasTrouble || undefined} aria-label={adminTip} data-tip={adminTip} onClick={() => setAdminOpen(true)}>
              <Settings size={18} />
              {hasTrouble ? <b className="count is-new">!</b> : news && <b className="count is-news" aria-hidden="true">↑</b>}
            </button>
          )}
          <hr />
          <button aria-label={tr("도움말")} data-tip={tr("도움말: 화면과 말뜻")} onClick={() => setHelpOpen(true)}>
            <CircleQuestionMark size={18} />
          </button>
          <Menu label={tr("내 계정")} tip={tr("내 계정 ({0})", { 0: user.name })} className="account-menu" trigger={<Avatar user={user} />}>
            {(close) => <>
              <p className="account-who"><Avatar user={user} /><span><b>{user.name}</b><small>{user.email}</small></span></p>
              <hr />
              <button onClick={() => { close(); setAccountOpen(true); }}><UserRound size={16} />{tr("계정 설정")}</button>
              <button onClick={() => { close(); logout(); }}><LogOut size={16} />{tr("로그아웃")}</button>
            </>}
          </Menu>
        </div>
      </header>
      <AnnouncementBars announcements={announcements} isLoggedIn />
      <main id="main" tabIndex={-1}>
        <Guard resetKey={location.pathname}>
          {route.page === 'board' && !guestPath && (
            <BoardView key={route.boardId} boardId={route.boardId} fromId={route.fromId} cardNumber={route.cardNumber} cardPage={route.cardPage} side={route.side} me={user} />
          )}
          {route.page === 'templates' && <Templates processId={route.processId} me={user} />}
        </Guard>
      </main>
      {/* Each window on its own: one that cannot be shown can be closed, and the page under it goes on. */}
      {searchOpen && <Guard kind="window" onClose={() => setSearchOpen(false)}><SearchDialog boards={boards.data ?? []} me={user} onClose={() => setSearchOpen(false)} /></Guard>}
      {noticesOpen && <Guard kind="window" onClose={() => setNoticesOpen(false)}><NoticesDialog me={user} onClose={() => setNoticesOpen(false)} /></Guard>}
      {calendarOpen && <Guard kind="window" onClose={() => setCalendarOpen(false)}><CalendarView key={user.id} userId={user.id} onClose={() => setCalendarOpen(false)} /></Guard>}
      {accountOpen && <Guard kind="window" onClose={() => { setAccountOpen(false); setAccountTab(undefined); }}><AccountDialog me={user} tab={accountTab} onClose={() => { setAccountOpen(false); setAccountTab(undefined); }} /></Guard>}
      {adminOpen && <Guard kind="window" onClose={() => setAdminOpen(false)}><AdminDialog me={user} needsOtp={needsOtp} onOtp={() => { setAdminOpen(false); setAccountTab('security'); setAccountOpen(true); }} onClose={() => setAdminOpen(false)} /></Guard>}
      {helpOpen && <Guard kind="window" onClose={() => setHelpOpen(false)}><HelpDialog onClose={() => setHelpOpen(false)} /></Guard>}
      {teamOpen && <Guard kind="window" onClose={() => setTeamOpen(false)}><TeamDialog me={user} onClose={() => setTeamOpen(false)} /></Guard>}
    </div>
  );
}
