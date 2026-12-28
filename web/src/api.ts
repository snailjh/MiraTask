import { t as translate, t, getLanguage, serverText } from './i18n.ts';
import { checkVersion } from './newVersion.ts';
import { keepPreviousData, QueryClient, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { setCompanyHolidays, setKoreanHolidays } from '../../shared/holidays.ts';
import type { RichNode } from '../../shared/richText.ts';
import type { AiFeature, UpdateStatus, AiModels, AiServer, Assignment, AuditEntry, Features, PendingInvite, Storage, BackupPlace, BatchRun, BatchSchedule, BoardItem, BoardDetail, Card, CardDetail, CardNote, Group, Guide, Holiday, Me, Notice, Process, ReportNote, SearchHit, ServerEvent, SimilarHits, SystemLink, ReportItems, User, Version, WorkReportSettings } from '../../shared/types.ts';
import { toast } from './ui.tsx';
import { setDraft } from './agentDrafts.ts';
import type { Tutorial } from '../../shared/tutorial.ts';
import { navigate } from './router.ts';
import { setPresence } from './presence.ts';
import { useSetting } from './settings.ts';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(t(message));
    this.status = status;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** How many changes are on their way to the server. */
let sending = 0;

export async function api<T = { id: number }>(method: Method, path: string, body?: unknown): Promise<T> {
  const isFile = body instanceof Blob;
  const payload = body === undefined || isFile ? body : JSON.stringify(body);
  const size = payload === undefined ? 0 : isFile ? body.size : (payload as string).length;
  if (method !== 'GET') sending++;
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'x-mira': '1', 'accept-language': getLanguage(), ...(body === undefined || isFile ? {} : { 'content-type': 'application/json' }) },
    body: payload,
    // Lets a save finish after the page is closed. Browsers cap such requests at 64 KB.
    keepalive: method !== 'GET' && size < 20_000,
  })
    .catch(() => {
      throw new ApiError(0, translate("서버에 연결할 수 없습니다. 네트워크를 확인해 주세요."));
    })
    .finally(() => {
      if (method !== 'GET') sending--;
    });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The session ended: ask who we are again, which brings up the login screen.
    if (res.status === 401 && path !== '/login') void queryClient.invalidateQueries({ queryKey: ['me'] });
    throw new ApiError(res.status, serverText(data, '요청을 처리하지 못했습니다.'));
  }
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    // Always try: pausing while offline would leave a change waiting with no sign of it.
    mutations: { networkMode: 'always' },
    queries: {
      networkMode: 'always',
      staleTime: 30_000,
      retry: (count, e) => count < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500),
    },
  },
});

export const refreshAll = () => queryClient.invalidateQueries({ predicate: (q) => !['me', 'ai'].includes(q.queryKey[0] as string) });

/** Reloads after a change, unless another one is on its way: the server would still answer without it, and undo it on screen. */
export const refreshAfterChange = () => (sending ? undefined : refreshAll());

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('GET', '/me') });
/** Whether the AI is on, and with `feature` that part of it too. */
/** Whether the AI, or that part of it, is on for the team. */
export const useTeamAi = (feature?: AiFeature) => {
  const me = useMe().data;
  return me?.aiEnabled !== false && !(feature && me?.aiFeatures?.[feature] === false);
};
/** Whether it is there for who is logged in: on for the team, and the summaries not turned off by themselves. */
export const useAiEnabled = (feature?: AiFeature) => {
  const hasSummaries = useSetting('aiSummaries');
  return useTeamAi(feature) && (feature !== 'summaries' || hasSummaries);
};
/** The parts that the 슈퍼관리자 turned on for the team. */
export const useFeatures = (): Features => useMe().data?.features ?? { workReport: false, koreanHolidays: true, naverCalendar: true, googleCalendar: true, icloudCalendar: true };
export const useBoards = () => useQuery({ queryKey: ['boards'], queryFn: () => api<BoardItem[]>('GET', '/boards') });
/** To the user's own board, 내 작업, from one that is gone or shut to them: it is no longer where to start either. */
export function goToOwnBoard() {
  localStorage.removeItem('mira.lastBoard');
  const own = queryClient.getQueryData<BoardItem[]>(['boards'])?.find((b) => b.isPersonal);
  navigate(own ? `/b/${own.id}` : '/', { replace: true });
}
export const useTutorial = () => useQuery({ queryKey: ['tutorial'], queryFn: () => api<Tutorial>('GET', '/tutorial') });
export const useUsers = () => useQuery({ queryKey: ['users'], queryFn: () => api<User[]>('GET', '/users') });
export const useGroups = () => useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('GET', '/groups') });
export const boardQuery = (id: number) => ({ queryKey: ['board', id], queryFn: () => api<BoardDetail>('GET', `/boards/${id}`) });
export const useBoard = (id: number) => useQuery({ ...boardQuery(id), enabled: id > 0 });
/** Gets a board as it is now, before it is shown. */
export const loadBoard = (id: number) => queryClient.fetchQuery({ ...boardQuery(id), staleTime: 0 });
export const useCard = (id: number) =>
  useQuery({ queryKey: ['card', id], queryFn: () => api<CardDetail>('GET', `/cards/${id}`), enabled: id > 0 });

export const useProcesses = () => useQuery({ queryKey: ['processes'], queryFn: () => api<Process[]>('GET', '/processes') });

// Under the card's key, so that they reload together with it.
export const useVersions = (cardId: number) =>
  useQuery({ queryKey: ['card', cardId, 'versions'], queryFn: () => api<Version[]>('GET', `/cards/${cardId}/versions`), gcTime: 0 });
export const useAssignments = (cardId: number) =>
  useQuery({ queryKey: ['card', cardId, 'assignees'], queryFn: () => api<Assignment[]>('GET', `/cards/${cardId}/assignees`) });
export const useVersion = (cardId: number, id: number) =>
  useQuery({
    queryKey: ['card', cardId, 'versions', id],
    queryFn: async () => ({ id, ...(await api<{ description: RichNode | null }>('GET', `/versions/${id}`)) }),
    enabled: id > 0,
    placeholderData: keepPreviousData,
  });

export const useGuide = (boardId: number) =>
  useQuery({ queryKey: ['guide', boardId], queryFn: () => api<Guide>('GET', `/boards/${boardId}/guide`) });
/** Only for admins. Also asked for now and then, as one that fails should not go unnoticed. */
export const useBackups = (isAdmin = true) =>
  useQuery({ queryKey: ['backups'], queryFn: () => api<BackupPlace[]>('GET', '/backups'), enabled: isAdmin, refetchInterval: 30 * 60_000 });
/** Only for 슈퍼관리자s: the newest release on GitHub and how this server takes it; asked often while it is put in place. */
export const useUpdate = (isSuper = true) =>
  useQuery({
    queryKey: ['update'],
    queryFn: () => api<UpdateStatus>('GET', '/update'),
    enabled: isSuper,
    // Often while an update is under way and while the new version is watched, which may go back meanwhile.
    refetchInterval: (q) => ((q.state.data?.applying && !q.state.data.applying.error) || q.state.data?.verifying ? 2000 : 30 * 60_000),
  });
/** Only for admins: what the attached files take, and the room left. Asked now and then, as a full disk stops uploads. */
export const useStorage = (isAdmin = true) =>
  useQuery({ queryKey: ['storage'], queryFn: () => api<Storage>('GET', '/storage'), enabled: isAdmin, refetchInterval: 30 * 60_000 });
/** Room that is running out: a few times what uploads always leave. */
export const isLowOnSpace = (s: Storage) => s.free < s.floor * 2.5;
/** Links to join that nobody has used yet: all for admins, or those into one board for its owners. */
export const useInvites = (boardId?: number, enabled = true) =>
  useQuery({ queryKey: ['invites', boardId ?? null], queryFn: () => api<PendingInvite[]>('GET', boardId ? `/invites?board=${boardId}` : '/invites'), enabled });
export const useAudit = () => useQuery({ queryKey: ['audit'], queryFn: () => api<AuditEntry[]>('GET', '/audit') });
/** Links to the other systems of the company. Who is from outside the team has none. */
export const useLinks = (enabled = true) => useQuery({ queryKey: ['links'], queryFn: () => api<SystemLink[]>('GET', '/links'), enabled });
/**
 * The days off of the company. Asked for by what shows or plans days, so that it is drawn again when they change:
 * the dates themselves are worked out by shared/holidays.ts.
 */
export const useHolidays = () =>
  useQuery({
    queryKey: ['holidays'],
    queryFn: async () => {
      // Korea's public holidays are a feature, which the 슈퍼관리자 may turn off.
      const [days, me] = await Promise.all([api<Holiday[]>('GET', '/holidays'), api<Me>('GET', '/me')]);
      setCompanyHolidays(days);
      setKoreanHolidays(me.features?.koreanHolidays ?? true);
      return days;
    },
    staleTime: Infinity,
  });
/** Only for admins. */
export const useBatch = () =>
  useQuery({ queryKey: ['guide', 'batch'], queryFn: () => api<{ schedule: BatchSchedule; runs: BatchRun[] }>('GET', '/batch') });
/** For admins: where the AI is. Under 'ai', so that choosing another server asks for its models anew. */
export const useAiServer = () => useQuery({ queryKey: ['ai', 'server'], queryFn: () => api<AiServer>('GET', '/ai/server') });
/** For admins. Asked anew whenever it is shown, as models come and go in LM Studio. */
export const useModels = () =>
  useQuery({ queryKey: ['ai', 'models'], queryFn: () => api<AiModels & { chosen: string | null; embedChosen: string | null; embedDefault: string | null }>('GET', '/ai/models'), retry: false, staleTime: 0 });

export const useCardNotes = (ids: number[]) =>
  useQuery({ queryKey: ['notes', ids.join()], queryFn: () => api<CardNote[]>('GET', `/card-notes?ids=${ids}`), enabled: ids.length > 0, placeholderData: keepPreviousData });

/** What is said of cards in the weekly report of some weeks. Under 'notes', so that a change to a board reloads it. */
export const useReportNotes = (weeks: string[], ids: number[]) =>
  useQuery({ queryKey: ['notes', 'report', weeks.join(), ids.join()], queryFn: () => api<ReportNote[]>('GET', `/report-notes?weeks=${weeks}&ids=${ids}`), enabled: ids.length > 0, placeholderData: keepPreviousData });

/** What a team's 주간업무 is made of. Under the board, so that a change to it reloads it. */
export const useWorkReport = (boardId: number) =>
  useQuery({ queryKey: ['board', boardId, 'work-report'], queryFn: () => api<WorkReportSettings>('GET', `/boards/${boardId}/work-report`) });

/** What cards say in the 주간업무: the list under 보고 in their bodies, and for the 과제 without one what the AI wrote. */
export const useReportItems = (ids: number[], drafts: number[]) =>
  useQuery({
    queryKey: ['notes', 'items', ids.join(), drafts.join()],
    queryFn: () => api<ReportItems>('GET', `/report-items?ids=${ids}&drafts=${drafts}`),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });

/** Also asked for now and then, as hidden tabs get no live updates. */
export const useNotices = () =>
  useQuery({ queryKey: ['notices'], queryFn: () => api<Notice[]>('GET', '/notices'), refetchInterval: 60_000, refetchIntervalInBackground: true });
/** `query` is the part of the address after the question mark; empty asks nothing. */
export const useSearch = (query: string) =>
  useQuery({
    queryKey: ['search', query],
    queryFn: () => api<SearchHit[]>('GET', `/search?${query}`),
    enabled: !!query,
    placeholderData: keepPreviousData,
  });

/** Cards about the same thing in other words, or why none can be found. */
export const useSimilar = (query: string) => {
  const aiEnabled = useAiEnabled('search');
  return useQuery({
    queryKey: ['search', 'similar', query],
    queryFn: () => api<SimilarHits>('GET', `/search/similar?${query}`),
    enabled: aiEnabled && !!query,
    placeholderData: keepPreviousData,
  });
};

interface Action {
  method: Exclude<Method, 'GET'>;
  path: string;
  body?: unknown;
}

/** What the server may tell about what was made or moved. */
interface Made {
  id: number;
  token: string;
  boardId: number;
  number: number;
  /** The card that a process went into a board there is as. */
  cardNumber?: number;
  /** How many later steps of a process have got other dates. */
  shifted?: number;
  /** On how many cards the AI gives the labels anew. */
  count?: number;
}

/**
 * Sends a change, shows any error, and reloads what is on screen.
 * `onDone` runs before the reload, which may remove the component that asked.
 */
export function useAction(onDone?: (made: Made) => unknown) {
  return useMutation({
    mutationFn: ({ method, path, body }: Action) => api<Made>(method, path, body),
    onSuccess: onDone && ((made: Made) => onDone(made)),
    onError: (e) => toast(e.message),
    onSettled: refreshAfterChange,
  });
}

/** Puts a page of a board of documents among the user's favorites, or takes it out: at once here, and then on the server. */
export function useStarPage() {
  const action = useAction();
  return (boardId: number, cardId: number) => {
    const key = ['board', boardId];
    const isStarred = !!queryClient.getQueryData<BoardDetail>(key)?.starred?.includes(cardId);
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<BoardDetail>(key, (old) => old && { ...old, starred: isStarred ? (old.starred ?? []).filter((id) => id !== cardId) : [...(old.starred ?? []), cardId] });
    action.mutate({ method: isStarred ? 'DELETE' : 'PUT', path: `/cards/${cardId}/star` });
  };
}

export type CardPatch = Partial<Pick<Card, 'columnId' | 'title' | 'priority' | 'dueDate' | 'startDate' | 'assigneeId' | 'labelIds' | 'parentId'>> & {
  description?: RichNode | null;
  /** When a step of a process is to begin. */
  dueFrom?: string;
  /** The body is what a page written by many at once has come to, in this session of its shared state. */
  collab?: string;
};

export function useSaveCard() {
  const action = useAction();
  return async (id: number, { columnId, ...fields }: CardPatch) => {
    if (columnId !== undefined) await action.mutateAsync({ method: 'POST', path: `/cards/${id}/move`, body: { columnId } });
    if (!Object.keys(fields).length) return;
    const { description } = fields;
    if (description !== undefined) {
      const key = ['card', id];
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<CardDetail>(key, (old) => old && { ...old, description });
    }
    // The body of a page written by many at once, from a session that is over: the page opens again on what came
    // since, so it is no error to show.
    if (fields.collab) {
      await api('PATCH', `/cards/${id}`, fields).then(refreshAfterChange, (e) => {
        if (!(e instanceof ApiError && e.status === 409)) throw (toast(e.message), e);
      });
      return;
    }
    const { shifted } = await action.mutateAsync({ method: 'PATCH', path: `/cards/${id}`, body: fields });
    if (shifted) toast(translate("뒤에 오는 단계 {0}개의 종료일도 옮겼습니다.", { 0: shifted }));
  };
}

/** Reloads data when someone else changes it. */
type CollabEvent = Extract<ServerEvent, { type: 'collab' | 'collab-presence' | 'collab-reset' }>;
const collabListeners = new Set<(e: CollabEvent) => void>();
/** Hears the changes others make to pages written by many at once, and who is on them. Gives back what stops it. */
export const onCollab = (listen: (e: CollabEvent) => void) => {
  collabListeners.add(listen);
  return () => void collabListeners.delete(listen);
};

export function useLiveUpdates() {
  const presence = useQuery({
    queryKey: ['presence'],
    queryFn: () => api<{ online: number[] }>('GET', '/presence'),
    refetchInterval: 15_000,
  });
  useEffect(() => {
    setPresence(presence.isError ? null : presence.data?.online ?? null);
  }, [presence.data, presence.isError]);
  useEffect(() => () => setPresence(null), []);
  useEffect(() => {
    let source: EventSource | null = null;
    let hasOpened = false;
    // An event that came while our own change was being saved: the reload after that change may
    // have been asked for before the event's change was made, so one more follows when all are saved.
    let missed = false;
    const unwatch = queryClient.getMutationCache().subscribe(() => {
      if (missed && !queryClient.isMutating()) {
        missed = false;
        void refreshAll();
      }
    });

    const connect = () => {
      source = new EventSource('/api/events');
      // Also runs after a reconnect, when events may have been missed. Then the server may also have a new version.
      source.onopen = () => {
        if (hasOpened) void checkVersion();
        hasOpened = true;
        void queryClient.invalidateQueries({ queryKey: ['me'] });
        void refreshAll();
        void queryClient.invalidateQueries({ queryKey: ['presence'] });
      };
      source.onmessage = (m) => {
        const e = JSON.parse(m.data) as ServerEvent;
        if (e.type === 'account-settings') {
          if (queryClient.getQueryData<Me>(['me'])?.user?.id === e.userId) void queryClient.invalidateQueries({ queryKey: ['me'] });
          return;
        }
        if (e.type === 'ai-settings') {
          void queryClient.invalidateQueries({ queryKey: ['me'] });
          void refreshAll();
          return;
        }
        if (e.type === 'announcement') {
          void queryClient.invalidateQueries({ queryKey: ['me'] });
          return;
        }
        if (e.type === 'direct-chats') {
          void queryClient.invalidateQueries({ queryKey: ['direct-chats'] });
          return;
        }
        if (e.type === 'agent-draft') return setDraft(e.cardId, e.agentId, e.text, e.commentId);
        // Each one is needed, in order, even while something of our own is being saved.
        if (e.type === 'collab' || e.type === 'collab-presence' || e.type === 'collab-reset') {
          for (const listen of collabListeners) listen(e);
          return;
        }
        // Our own change is still being saved, and reloading now could undo it on screen.
        if (queryClient.isMutating()) {
          missed = true;
          return;
        }
        if (e.type === 'board') {
          void queryClient.invalidateQueries({ queryKey: ['board', e.boardId] });
          // One's own board has cards of all the others.
          const own = queryClient.getQueryData<BoardItem[]>(['boards'])?.find((b) => b.isPersonal);
          if (own) void queryClient.invalidateQueries({ queryKey: ['board', own.id] });
          void queryClient.invalidateQueries({ queryKey: ['card'] });
          void queryClient.invalidateQueries({ queryKey: ['notes'] });
          void queryClient.invalidateQueries({ queryKey: ['boards'] }); // it counts cards, as do the processes
          void queryClient.invalidateQueries({ queryKey: ['processes'] });
          void queryClient.invalidateQueries({ queryKey: ['calendar'] }); // a card given, dated or done shows in 내 일정
          void queryClient.invalidateQueries({ queryKey: ['tutorial'] }); // what was made may be a mission done
        } else {
          void queryClient.invalidateQueries({ queryKey: [e.type] });
          // Our own name or role may be what changed.
          if (e.type === 'users') void queryClient.invalidateQueries({ queryKey: ['me'] });
        }
      };
    };

    // Browsers allow only six connections per server, so hidden tabs give theirs up.
    const sync = () => {
      if (document.hidden) {
        source?.close();
        source = null;
      } else if (!source) {
        connect();
      }
    };

    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      unwatch();
      source?.close();
    };
  }, []);
}
